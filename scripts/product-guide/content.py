"""Reviewed customer-facing exercise instructions."""

REPORT = "Business Analysis > Compare metrics > Build analysis"
BUSINESS_OVERVIEW = "Dashboards > General Business Overview"
OPEN_OVERVIEW = "Click Use Dashboard (Open Dashboard if selected)."

GUIDES = {
    "start-here": {
        "title": "Decisionate product guide",
        "summary": "The complete guide to Decisionate, with exercises, sample data and a source index.",
        "slides": [
            ("Choose a practice exercise", "Help & Support > PowerPoint guides > Browse chapter guides", [
                ("Open a chapter", "Use Physical shops for store comparisons or Online and mixed sales for reports, relationships and recorded advertising returns."),
                ("Pick what to practise", "Customers and sales covers repeat buying and enquiry conversion. Money and cash covers product margins and payments."),
                ("Plan or monitor", "Use Planning and weekly review for budgets and weekly targets. Use Connections and source formats for connection practice."),
                ("Find the files", "Open the chapter's Add the sample datasets slide. It lists the exact files you need for each exercise."),
            ], "Start in the sidebar. On small screens, choose a Business Analysis tab under Analysis tool."),
            ("Add practice files to your workspace", "Datasets > Sample datasets", [
                ("Open the chapter's topic", "Click the topic from the chapter's setup slide, such as Physical shops. Use a test workspace if available."),
                ("Import each file", "Click Add to workspace beside each required filename. Wait for Added, then find the file in the dataset list below."),
                ("Check dates and fields", "Open the dataset to see its columns. Use the date range and column names printed in the exercise, not today's defaults."),
                ("Keep practice separate", "Don't mix samples with live data or send practice reports to customers. Remove samples when you no longer need them."),
            ], "Practice data is fictional and is only imported when you choose Add to workspace."),
            ("Review a recorded decision", "Decisions", [
                ("Open the decision", "Select the action you previously created. If you have none yet, use the staffing decision exercise in Physical shops."),
                ("Update a manual decision's plan", "Under Decision Overview, change the review date or priority. Click Save Overview. This does not save edits to Outcome Tracking."),
                ("Record what happened", "Under Outcome Tracking, check Expected Outcome, enter the actual outcome and click Save Outcome before leaving."),
                ("Check the saved record", "Open Decisions in the sidebar and reopen the decision. Check the saved review date and outcome. Record what you learned before closing it."),
            ], "For a decision with automatic targets, review the action and result separately on or after the review date."),
            ("Review workspace settings and access", "Settings", [
                ("Check the current workspace", "Confirm the name in the workspace selector before changing settings or inviting anyone."),
                ("Check member access", "Under Workspace Members, invite only the people who should see the workspace's data."),
                ("For agency workspaces", "Under Client Workspaces, invite a client owner or link an eligible existing workspace. Agency and client access are separate."),
                ("Find related pages", "Use Billing in the sidebar to review your plan. Use Help & Support for written guidance and account help."),
            ], "Don't include account credentials in a support request."),
        ],
    },
    "storefront": {
        "title": "Physical shops",
        "summary": "Dashboards, local visibility, unusual changes, forecasts and the impact of a staffing change.",
        "sample_setup": [
            ("Dashboard, forecast or anomaly check", "square-store-daily.csv"),
            ("Local visibility and store orders", "google-business-profile.csv and lightspeed-x-north-orders.csv"),
            ("Staffing impact", "lightspeed-x-north-orders.csv and lightspeed-r-lake-orders.csv"),
            ("Shop visits and orders", "north-shop-door-counts.csv and lightspeed-x-north-orders.csv"),
        ],
        "slides": [
            ("Count visits to North Shop", REPORT, [
                ("Start with one file", "Click New report if another analysis is open. Click Add dataset, search for north-shop-door-counts.csv and select it."),
                ("Choose the count", "Under Date column select date. Check store_visits. Enter North Shop visits under Report name."),
                ("Set the week", "In Analysis settings set Start to 2026-11-23, End to 2026-11-29 and Group results by to weekly. Click Preview analysis."),
                ("Check the total", "Look at the visits total: 1,200. The previous week had 1,000 visits, so visits rose by 200, or 20%. There is no correlation option with one dataset."),
            ], "This fixed-date sample counts entries through the door, not individual people. Keep this report open for the next step."),
            ("Add orders to the same report", REPORT, [
                ("Keep the visits selection", "From the visits preview click Build analysis. Click Add dataset, search for lightspeed-x-north-orders.csv and select it."),
                ("Select orders", "On the Lightspeed file set Date column to date and check orders. Keep store_visits checked in the first file."),
                ("Compare totals only", "Leave the same week selected. In Analysis settings clear Enable correlation analysis. Click Preview analysis."),
                ("Read and keep the result", "Check the totals: 1,200 visits and 442 orders for North Shop. Click Save report to keep the analysis."),
            ], "The two files count different things. They cannot tell you which visitors bought, or why orders changed."),
            ("Compare orders across shop locations", BUSINESS_OVERVIEW, [
                ("Open the dashboard and choose the dataset", f"{OPEN_OVERVIEW} Under Dataset, select square-store-daily.csv."),
                ("Choose the date column and close Filters", "Click Filters in the dashboard toolbar. Under Date column, select date. Click Filters again to close the panel."),
                ("Choose the metric and shops", "Click Edit dashboard, then Compare Groups. Under Metric to compare, select Orders. Under Dimension column, select branch. Check North Shop and Lake Shop."),
                ("Close the editor and set the dates", "Click Done editing. In the controls above the chart, set Start date to 2026-01-01 and End date to 2026-11-29."),
            ], "Don't see the file? Open Datasets > Sample datasets > Physical shops and click Add to workspace beside it."),
            ("Read and share the shop comparison", BUSINESS_OVERVIEW, [
                ("Continue from the previous exercise", "Stay on the shop comparison if it's open. Otherwise, follow Compare orders across shop locations to set up the chart."),
                ("Show weekly order totals", "In the controls above the chart, under Group by select Weekly and under Aggregate select Sum. Under Chart, select Line."),
                ("Read the chart", "Under Scale, select Actual to see order counts. Each line is one shop. Hover over a week to see the values for that week."),
                ("Email a read-only link if needed", "At the top of the dashboard, click Share link. Under Recipients, enter an email address you control, then click Send email."),
            ], "Choose Indexed under Scale to compare how orders changed, not how many orders each shop had."),
            ("Track several measures for one shop", BUSINESS_OVERVIEW, [
                ("Set the source", f"{OPEN_OVERVIEW} Under Dataset, select square-store-daily.csv. Open Filters, select date under Date column, then click Filters to close."),
                ("Filter one shop", "Click Edit dashboard, then Select Metrics. Under Dimension column choose branch. Under Unique values select North Shop."),
                ("Choose the lines and target", "Check Orders and Net sales. Under Target metric leave Choose a metric to hide the gauge, or select Orders and enter a target. Click Done editing."),
                ("Choose dates and compare", "Above the chart set Start date to 2026-01-01, End date to 2026-11-29 and Group by to Weekly. Use Indexed under Scale for relative changes; orders and dollars have different units."),
            ], "Select Metrics compares different measures for one group. Compare Groups compares one measure across different shops."),
            ("Verify or stop one shared dashboard link", "Dashboards", [
                ("Find your test email", "After sending the shop comparison to yourself, open the link from that email in a private browser window."),
                ("Check the recipient view", "Check the date range and the shop names or measures on the chart. The recipient cannot edit the dashboard setup."),
                ("Stop that link", "In your signed-in window, open Dashboards in the sidebar. Under Shared links find the recipient and creation date. Click that row's trash icon, then Stop this link."),
                ("Verify the change", "Reload the stopped link in the private window. It should no longer open the dashboard; other links you have not stopped stay active."),
            ], "Use a test address you control. Forwarding an active link also forwards access."),
            ("Compare local visibility with store orders", REPORT, [
                ("Choose the sources", "Click Add dataset and select google-business-profile.csv. Repeat for lightspeed-x-north-orders.csv."),
                ("Choose the metrics", "Set Date column to date on both. Select directions_clicks from Business Profile and orders from Lightspeed."),
                ("Set the period and run it", "In Analysis settings, set Start to 2026-01-01 and End to 2026-11-29. Under Group results by, select weekly. Check Enable correlation analysis, then click Preview analysis."),
                ("Read the relationship", "Check the matched periods, coefficient and observed delay. Clear Enable correlation analysis and preview again for just a side-by-side comparison."),
            ], "Direction clicks are not recorded visits, orders or proof that the profile caused purchases."),
            ("Forecast seasonal shop orders", "Forecasts > Forecast setup", [
                ("Choose the metric", "Under Dataset, select square-store-daily.csv. Under Metric, select Orders. Under Date column, select date."),
                ("Filter to one shop", "Under Dimension column, select branch. Under Unique values, select North Shop."),
                ("Set the history", "Below the column controls, select Up to 3 years under Period, Weekly under Group by and Sum under Aggregate. Check Business has seasonal activity."),
                ("Read the forecast", "Results update when the setup changes. Review the model basis, validation and warnings before using it to plan staffing."),
            ], "A forecast extends historical patterns; it doesn't tell you what a deliberate change will do."),
            ("Check for unusual shop orders", REPORT, [
                ("Choose the source", "Click Add dataset and choose square-store-daily.csv. Set Date column to date and check orders. To check one shop, select branch under Dimension column and choose North Shop."),
                ("Set the period", "In Analysis settings, set Start to 2026-01-01 and End to 2026-11-29. Under Group results by, select weekly. Keep Detect unusual changes checked."),
                ("Run the check", "Click Preview analysis. In Analysis preview, find Anomaly detection and compare actual values with the expected range."),
                ("Review the baseline", "Check the baseline coverage around October 2026. Not assessed does not mean the week was normal."),
            ], "An unusual change is a reason to investigate, not an explanation of what happened."),
            ("Prepare a staffing report", REPORT, [
                ("Add the two shops", "Click Add dataset for lightspeed-x-north-orders.csv and again for lightspeed-r-lake-orders.csv. On each dataset, set Date column to date and check orders."),
                ("Name the report and set the dates", "Enter Shop staffing check under Report name. In Analysis settings, set Start to 2024-01-01, End to 2026-11-29 and Group results by to weekly."),
                ("Run the preview", "Keep Enable correlation analysis checked and click Preview analysis. Check timing evidence and overlapping history."),
                ("Keep the evidence", "Click Save report. The next exercise uses the saved report to create a decision."),
            ], "Saving a report doesn't record a decision or confirm that a staffing change helped."),
            ("Create a staffing decision from the report", "Business Analysis > Compare metrics > Saved reports", [
                ("Open the saved report", "Select Shop staffing check. In Analysis preview, go to Decisions and outcomes and click Create decision."),
                ("Describe the action", "Use Review the result myself for this practice example. Enter Add staff at North Shop in What will you change?"),
                ("Choose the result and date", "Enter More weekly orders, choose North Shop orders under Result to review, and set Review on to a date after the change."),
                ("Create the decision", "Submit the decision. You can find Add staff at North Shop again from Decisions in the sidebar."),
            ], "This is a fictional action. In the next exercise, use the recorded decision to assess it."),
            ("Assess the staffing change", "Business Analysis > Business impact > Assessment setup", [
                ("Open the decision", "Choose Add staff at North Shop in Decision to review. Enter 2026-03-02 under When did you implement the change?"),
                ("Choose the comparison", "Select lightspeed-r-lake-orders.csv and orders. Explain that Lake Shop's staffing stayed the same and confirm it was unaffected. Report other changes."),
                ("Check timing and run it", "If asked, choose the earlier relationship that informed the decision. Check Dates and data requirements, then click Analyze business impact."),
                ("Read and save", "In Assessment preview, review the estimated difference and warnings before choosing Save assessment to decision."),
            ], "If the evidence is insufficient, review what is missing rather than treating the change as proven."),
        ],
    },
    "commerce": {
        "title": "Online and mixed sales",
        "summary": "Single- and multi-dataset reporting, timing, alerts for unusual changes and return on spend.",
        "sample_setup": [
            ("One-source report", "shopify-daily.csv or woocommerce-daily.csv"),
            ("Multi-source report or relationship", "search-console-daily.csv and google-analytics-daily.csv"),
            ("Sales: combined or separate exports", "sales-by-channel.csv OR paid-social-sales.csv and paid-search-sales.csv"),
            ("Channel spending or platform return", "meta-ads-daily.csv and google-ads-daily.csv"),
        ],
        "slides": [
            ("Review sales from one source", REPORT, [
                ("Choose the source and metrics", "Click Add dataset and choose shopify-daily.csv or woocommerce-daily.csv. Under Date column, select date. Check orders and net_sales."),
                ("Set the report dates", "In Analysis settings, set Start to 2026-01-01 and End to 2026-11-29. Under Group results by, select weekly."),
                ("Run the report", "Click Preview analysis and compare the order and sales trends in Analysis preview."),
                ("Keep the report", "Use Save report to keep your result. Use Share link only if you want to send a read-only test copy."),
            ], "Orders and money use different units. An indexed chart compares how they move, not their actual amounts."),
            ("Compare search interest and web traffic", REPORT, [
                ("Choose the sources", "Click Add dataset. In Search datasets, type search-console and click search-console-daily.csv. Click Add dataset again and select google-analytics-daily.csv."),
                ("Map the metrics", "On the Search Console dataset, check clicks. On Google Analytics, check sessions. Set Date column to date for both."),
                ("Enter the question and dates", "Under Business question, enter: Did search clicks and site visits move together?\nIn Analysis settings, set Start to 2026-01-01 and End to 2026-11-29."),
                ("Run and read", "Select weekly under Group results by. Check Enable correlation analysis. Under Relationship direction, choose which metric leads, then click Preview analysis."),
            ], "Search clicks and web sessions are not the same thing and cannot be used as a matched sales funnel."),
            ("Change direction or start a fresh report", "Business Analysis > Compare metrics", [
                ("Open the comparison", "Under Saved reports, choose your saved report, or preview the search and web traffic exercise first."),
                ("Test the opposite timing", "In Analysis preview, find Relationship direction for the pair. Select the opposite direction and wait for processing. Compare the coefficient and observed delay."),
                ("Compare without testing timing", "Click Build analysis. In Analysis settings clear Enable correlation analysis, then click Preview analysis. Metric totals and trends remain available."),
                ("Start over without deleting a report", "Click New report. Confirm only if you want to discard unsaved inputs. Choose the new dataset(s) in Build analysis."),
            ], "Save a result you want to keep before starting over. New report does not delete an already saved report."),
            ("Check a relationship between two metrics", "Relationships", [
                ("Set Dataset A", "Select search-console-daily.csv, choose date for Date column, and choose clicks for Metric."),
                ("Set Dataset B", "Select google-analytics-daily.csv. Use date and sessions."),
                ("Check the timing settings", "Set Group by to Weekly and Minimum historical observations to 30. Under Relationship direction choose Automatic (recommended), or choose which metric to test first."),
                ("Run and save", "Click Preview relationship. Check the matched periods and observed delay before choosing Save relationship."),
            ], "A coefficient describes a pattern. It does not tell you who bought or what caused the change."),
            ("Compare recorded revenue per dollar", "Business Analysis > Return on spend", [
                ("Choose the source", "Choose Both in the same dataset and select sales-by-channel.csv. Set From to 2026-01-01, To to 2026-11-29 and Currency to CAD."),
                ("Choose the columns", "Select net_sales as Revenue column, spend as Spending column and channel under Show separate results for."),
                ("Choose the evidence type", "Select Sales records with one channel per sale. Confirm that the dates, currency and single counting of sales and spending are correct for the sample."),
                ("Run and compare", "Click Compare results. Read recorded revenue per dollar for each channel. Use Save comparison if you need it again."),
            ], "Revenue per dollar is not profit or the amount of sales an ad caused."),
            ("Read the advertising platform's own return", "Business Analysis > Return on spend", [
                ("Choose the source and dates", "Choose Both in the same dataset. Under Dataset, select google-ads-daily.csv. Set From to 2026-01-01, To to 2026-11-29 and Currency to CAD."),
                ("Choose the columns", "Set Revenue column to conversions_value and Spending column to cost. Keep the result combined for this example."),
                ("Change the evidence type", "Under Where do your revenue figures come from?, choose Each ad platform's own sales figures. Confirm the records and click Compare results."),
                ("Read the result carefully", "The platform gives its own estimate of revenue. Don't add its return to recorded sales or treat estimates from different platforms as separate sales."),
            ], "The Meta Ads file has spending and traffic, but not assigned sales for this exercise."),
            ("Use two sales files and two spending files", "Business Analysis > Return on spend", [
                ("Choose the layout", "Click New comparison if a result is open. Select Revenue and spending in different datasets. Set From to 2026-01-01, To to 2026-11-29, Currency to CAD and Comparison name to Both channels."),
                ("Add recorded revenue", "Under Revenue dataset choose paid-social-sales.csv; under Revenue column choose net_sales. Click Add revenue source and select paid-search-sales.csv and net_sales."),
                ("Add the matching costs", "Under Spending dataset choose meta-ads-daily.csv and spend. Click Add spending source and select google-ads-daily.csv and cost. Do not use either platform's sales estimate."),
                ("Check dates and run", "Open Dates and filters for each source. Choose date_start for Meta, date for the other three, and Daily totals for each. Select Sales records with one channel per sale, confirm and click Compare results."),
            ], "One comparison gives one blended return. To rank channels, use the sales-by-channel exercise instead. Never add that file to its two extracts."),
        ],
    },
    "customers": {
        "title": "Customers and sales",
        "summary": "Repeat purchases, sales conversion, product matching and dataset joins.",
        "sample_setup": [
            ("Customer retention", "square-customer-purchases.csv"),
            ("Repeat buying across two sources", "store-member-purchases.csv and web-member-purchases.csv"),
            ("Sales conversion", "hubspot-enquiry-cohorts.csv or salesforce-referral-cohorts.csv"),
            ("Product matching or dashboard join", "square-product-lines.csv and shopify-product-lines.csv"),
        ],
        "slides": [
            ("Count customers who bought again", "Business Analysis > Customer retention", [
                ("Choose the purchases", "Under Purchase dataset, select square-customer-purchases.csv. Use date as Purchase date column."),
                ("Identify customers and orders", "Choose customer_id as Customer ID column and order_id as Purchase ID column."),
                ("Set follow-up and run", "Set First recorded purchases from to 2025-01-01 and History through to 2026-11-29. Choose 60 days for Time to buy again."),
                ("Read the result", "Confirm the completed purchase records and click Show results. Compare the repeat rate for buyers who had enough time to return."),
            ], "First purchase means first seen in the available history, not necessarily first-ever."),
            ("Find where sales enquiries drop off", "Business Analysis > Sales conversion", [
                ("Choose the sales process", "Select hubspot-enquiry-cohorts.csv. Use date for Date column and Daily counts under Records contain."),
                ("Set the dates and group", "Set From to 2026-01-01 and To to 2026-09-30. Use lead_source under Show separate results for to compare Referral and Walk-in."),
                ("Map the steps", "Name steps 1 and 2 Enquiries and Quotes. Select enquiry_leads and quoted_leads under Count column. Click Add step for Sales; choose closed_orders."),
                ("Run and read", "Confirm each step counts the same people over the same follow-up window, then click Show results. Review the largest drop-off."),
            ], "Independent website visits and shop orders don't form a matched funnel."),
            ("Match shop and online products by SKU", "Entity Matching > Choose source datasets", [
                ("Choose the two product files", "Set Entity type to Products. Under Datasets, remove other selections with the X. Search for and select square-product-lines.csv, then shopify-product-lines.csv."),
                ("Choose one identifier in each file", "For each dataset set Identity column to sku and Record date column to date. A product's SKU identifies it; its units and sales are not identifiers."),
                ("Set the first total", "In Combine totals, enter Units sold under Total name. Select quantity under BOTH filenames. This puts the two stores' quantities into one measure."),
                ("Add sales as a second measure", "Click Add another total, name it Net sales, then select net_sales for BOTH files. Confirm the same-unit and no-double-counting statement. Click Preview matches."),
            ], "Use separate totals for units and dollars. Neither total changes which SKUs match."),
            ("Save the product match and check the totals", "Entity Matching > Match preview", [
                ("Check the preview", "Continue from Match shop and online products by SKU. Check that the selected identity column is sku for both files and that each has 32 rows."),
                ("Resolve only uncertain identities", "An exact SKU needs no manual confirmation in Products mode. If Matches needing confirmation appears, confirm only identities you know are the same."),
                ("Save the result", "Click Save linked history. In Saved linked history, expect 6 identities, 51 rows matched across sources and 13 unlinked source rows. Unlinked does not mean deleted."),
                ("Inspect your measures", "In Combined totals by match, read Units sold and Net sales separately. Inspect Entity summary by source for the contributions. Click Compare product sales."),
            ], "P-00 occurs only in Square and P-05 only in Shopify. A missing store contribution is not an observed zero."),
            ("Rank linked products and inspect a sale", "Business Analysis > Product sales", [
                ("Choose the saved match", "Under Linked products, select the history you saved for Square and Shopify. Under Rank products by, choose Units sold."),
                ("Choose shared dates", "Set From to 2025-01-02 and To to 2025-02-01. Confirm the sources use the same measure and do not count any sale twice. Click Show results."),
                ("Inspect a product", "Select a product in the ranking. Compare the two stores, select a Trend source and inspect Recent source rows to see where the total came from."),
                ("Rank by dollars instead", "Click Edit comparison. Under Rank products by choose Net sales. Confirm the records and click Show results again. Use Save comparison to keep a result."),
            ], "Square covers Jan 1 to Feb 1, 2025; Shopify covers Jan 2 to Feb 2. This exercise uses only their shared dates."),
            ("Match customers who bought in store and online", "Entity Matching > Choose source datasets", [
                ("Select the purchase extracts", "Set Entity type to Customers. Under Datasets remove unrelated files, then search for and select store-member-purchases.csv and web-member-purchases.csv."),
                ("Set the customer identity", "For each dataset choose email under Identity column and date under Record date column. Leave Combine totals blank: this exercise counts repeat purchases, not dollars."),
                ("Preview and save", "Click Preview matches. Review the selected fields and groups. Click Save linked history, then Compare repeat purchases."),
                ("Identify purchases", "In Customer retention, choose Customers matched across sources under Purchase records. Select the saved history under Linked customers. For each source select its order_id under Purchase ID."),
            ], "Use only these two extracts together. The separate square-customer-purchases sample already contains those transactions."),
            ("Check whether buyers returned within 60 days", "Business Analysis > Customer retention", [
                ("Open the linked purchases", "Continue with the linked customers and purchase IDs from the previous slide. A purchase ID identifies the sale, not the person."),
                ("Enter the observation dates", "Set First recorded purchases from to 2025-01-01 and History through to 2026-11-29. Under Time to buy again choose 60 days."),
                ("Run the comparison", "Confirm that the records cover completed purchases and no purchase is duplicated across sources. Click Show results."),
                ("Read the return journey", "Compare eligible buyers with repeat buyers. Check the first and next purchase sources: the sample return path is from store-member-purchases to web-member-purchases."),
            ], "Buyers without the full follow-up period are not counted as having failed to return."),
            ("Align sales on a dashboard by month", BUSINESS_OVERVIEW, [
                ("Open the dashboard and choose the dataset", f"{OPEN_OVERVIEW} Under Dataset, select square-product-lines.csv."),
                ("Pick the comparison", "In the toolbar, click Compare data and check shopify-product-lines.csv. For both sources, set Date column to date and check net_sales under Metrics or columns to include."),
                ("Run the join", "Click Join selected data. Compare the aligned result and check the number of overlapping periods."),
                ("Review or undo", "Open Review joined data to see the settings. Choose Reset joined data to remove the generated dataset and return to the originals."),
            ], "A dashboard join aligns time periods. Entity Matching compares identifiers like SKUs."),
        ],
    },
    "finance": {
        "title": "Money and cash",
        "summary": "Product or service profitability, costs, payments and cash scenarios.",
        "sample_setup": [
            ("Product profitability", "quickbooks-product-margin.csv"),
            ("Cash flow: one schedule", "xero-cash-schedule.csv"),
            ("Cash flow: separate schedules", "freshbooks-expected-receipts.csv and sage-expected-bills.csv. zoho-books-receipts.csv can replace FreshBooks."),
            ("Payments and processing costs", "stripe-payments.csv"),
        ],
        "slides": [
            ("Compare profitability by product", "Business Analysis > Profitability", [
                ("Choose the source and dates", "Choose Both in the same dataset. Under Dataset, select quickbooks-product-margin.csv. Set From to 2026-01-01, To to 2026-11-29 and Currency to CAD."),
                ("Choose the money columns", "Set Revenue column to net_sales and Cost column to inventory_cost. Click Add another cost. Under Cost column 2 select fulfillment_cost."),
                ("Choose how to group and run", "Set Show separate results for to product. Confirm the recorded figures and click Compare results."),
                ("Read the two measures", "Money left is the amount after selected costs. Margin is the share of revenue left. The product with the best margin may not leave the most money."),
            ], "Don't count a total and its components together. Money left after selected costs isn't automatically net profit."),
            ("Build a cash plan from one schedule", "Business Analysis > Cash flow planning", [
                ("Choose the layout", "Select Both in the same dataset and choose xero-cash-schedule.csv as Payment schedule dataset."),
                ("Map the payment fields", "Use expected_payment_date, expected_revenue for Expected money in and expected_expenses for Expected money out."),
                ("Enter the starting values", "Set Plan starts to 2026-11-30, Plan length to 8 weeks, Cash available at the start to 2,000 and Currency to CAD."),
                ("Try a late payment and higher bills", "Open Cash buffer and what-if changes. Set Minimum cash to keep to 1000, money in adjustment to 0%, money out adjustment to 20%, and Receipts arrive later (days) to 7. Confirm and click Preview cash plan."),
            ], "Compare the original and adjusted balances. The plan doesn't verify cash at your bank or move money."),
            ("Read the first week of the cash plan", "Business Analysis > Cash flow planning", [
                ("Open the preview", "Run the one-schedule exercise first. Below Closing cash by week, locate the row starting 2026-11-30. Both scenarios begin with CAD 2,000."),
                ("Read Original schedule", "Expected receipts are 2,600 and bills are 2,500. Closing cash is 2,000 + 2,600 - 2,500 = 2,100."),
                ("Read With adjustments", "Receipts arrive seven days later, so none arrive this week. Bills increase to 2,500 x 1.20 = 3,000. Closing cash is -1,000: 2,000 below your 1,000 buffer."),
                ("Change just one assumption", "Click Edit comparison. Set Receipts arrive later (days) to 0, leave bills at +20%, confirm and click Preview cash plan again. The first adjusted closing cash becomes 1,600."),
            ], "A minus sign means the plan needs cash, not that your bank account has already been charged."),
            ("Build a cash plan from two schedules", "Business Analysis > Cash flow planning", [
                ("Choose the layout", "Select Incoming and outgoing payments in different datasets. Under Currency, select CAD."),
                ("Choose Money in", "Select freshbooks-expected-receipts.csv and use expected_payment_date and expected_revenue. Zoho Books can replace FreshBooks, not be added to it."),
                ("Choose Money out", "Select sage-expected-bills.csv and expected_expenses. In each source open Dates and filters and choose expected_payment_date. Add money in/out source only for other, distinct payments."),
                ("Set the starting values", "Set Plan starts to 2026-11-30, Plan length to 8 weeks and Cash available at the start to 2,000. Under Cash buffer and what-if changes, set Minimum cash to keep to 1,000."),
            ], "Confirm the records and click Preview cash plan. Compare the lowest closing balance with your cash buffer."),
            ("Review collected payments and fees", REPORT, [
                ("Choose the payment source", "Click Add dataset and choose stripe-payments.csv. Under Date column, select date. Check amount_paid and processing_cost."),
                ("Set the period", "In Analysis settings, set Start to 2026-01-01 and End to 2026-11-29. Under Group results by, select monthly."),
                ("Run the report", "Click Preview analysis. Compare payments and fees for the same month."),
                ("Check currency and overlap", "Amounts in this file are in CAD, not cents. A Stripe payment may cover a sale already in a commerce export."),
            ], "Reconcile two records for the same transaction; don't add them as if they were two sales."),
        ],
    },
    "planning": {
        "title": "Planning and weekly review",
        "summary": "Use Budget Allocation to test a different split at the same total spend. Check weekly targets and review the result of a decision.",
        "rolling": ["service-budget-allocation-weekly.csv", "weekly-shop-targets.csv", "weekly-shop-operations.csv"],
        "sample_setup": [
            ("Budget Allocation", "service-budget-allocation-weekly.csv"),
            ("Weekly targets", "weekly-shop-targets.csv"),
            ("Weekly delivery test", "weekly-shop-targets.csv and weekly-shop-operations.csv"),
        ],
        "sample_note": "The imported filenames include the week-ending date. Select the most recent copy in your analysis.",
        "slides": [
            ("Test two ways to spend the same CAD 8,000", "Budget Allocation > Set up budget", [
                ("Start the plan", "Click New plan if another plan is open. In Set up budget, enter Workshop test under Plan name, 8000 under Total budget, CAD under Currency and 4 under Planning weeks."),
                ("Set a future start", "Under Starts on Monday, choose the next Monday. Under Result to improve, click Outcome dataset, search for service-budget-allocation-weekly and select the newest dated copy."),
                ("Map the result", "Under Result metric select service orders (service_orders). Under Date column choose date. Under Records contain choose Complete weekly totals (Monday dates)."),
                ("Set option 1", "Under Option 1 name type Workshops. Under Workshops dataset choose the same file. Select workshop_spend for Spending metric, date for Date column, and Complete weekly totals (Monday dates)."),
            ], "Budget Allocation needs enough recent matching history. Add a current copy of the sample if the week has changed."),
            ("Finish the spending setup and run the plan", "Budget Allocation > Set up budget", [
                ("Set option 2", "Under Option 2 name type Partnerships. Under Partnerships dataset select the same dated file. Under Spending metric choose partner_spend and under Date column choose date."),
                ("Identify complete weeks", "For Partnerships, set Records contain to Complete weekly totals (Monday dates). Check this setting on the result and both options. Do not add a third option."),
                ("Confirm the example", "Leave Spending limits and Other business influences unchanged. Check the two statements confirming comparable spending and that you considered outside influences."),
                ("Run the model", "Click Preview budget. If Results says no complete matching weeks, click Edit setup, check all three Records contain fields and the file dates, then preview again."),
            ], "One row in this file is a whole week, not one day. Choosing Daily totals makes the six other days look missing."),
            ("Read and save a budget proposal", "Budget Allocation > Results", [
                ("Open a result", "Preview a budget first, or reopen one in Saved plans. Check that the two mixes use the same total budget."),
                ("Read the bars and estimate", "Gray keeps the recent spending mix. Green shows the suggested test. Check estimated additional results and the model range."),
                ("Review the limit", "Read Actual spend under each option: its last 8 weeks' average times 4 planning weeks. The 20% cap is based on this amount, not the gray bar. Open What this estimate is based on."),
                ("Save or make a decision", "Click Save plan. To record a test, click Create Decision, complete Decision name, Action to take, Expected result and Review date, then click Create Decision and Open decision."),
            ], "This is a budget to test, not a guarantee. Decisionate does not change your spending."),
            ("Why the sample moves CAD 751.33", "Budget Allocation > Results", [
                ("Start with historical spending", "Recent spending at a four-week pace is about 3,939.65 for Workshops and 4,250.74 for Partnerships, about 8,190.39 in all. Your new budget is only 8,000."),
                ("Read the gray bars", "To keep the old proportions within 8,000, the planner assigns 3,848.07 to Workshops and 4,151.93 to Partnerships. These are not actual past payments."),
                ("Find the lowest allowed spend", "Partnerships can fall at most 20% below its historical pace. Keeping 80% of 4,250.74 gives about 3,400.60, the minimum in spendable cents."),
                ("Read the green bars", "The sample proposes 3,400.60 for Partnerships and the remaining 4,599.40 for Workshops. Compared with gray, 4,151.93 - 3,400.60 = 751.33 moves. Total: still 8,000."),
            ], "These are worked sample figures for the four-week CAD 8,000 plan, not a universal recommendation to move 20%."),
            ("Start a one-week spending test from a forecast", "Forecasts > Forecast setup", [
                ("Project weekly orders", "In Forecasts choose the newest service-budget-allocation-weekly sample, the service_orders metric and date column. Choose Weekly and Sum."),
                ("Set a goal", "Below the chart under Plan your next move, choose an upcoming Monday under Week starting. Enter your Weekly goal for service orders. Check the gap, then click Test a spending split."),
                ("Test one week", "In Budget Allocation on the same page, keep the week and goal. Enter CAD 2,000. Set Records contain to Complete weekly totals for the outcome and both spending options. Map Workshops and Partnerships, confirm the assumptions and click Preview budget."),
                ("Create the decision", "Compare both spending estimates with Your goal. On a supported preview, click Create Decision, review the proposed action, expected result and review date, then click Create Decision. The plan and decision are linked."),
            ], "Do not add the estimated gain to the Forecasts number. A target is not a promised result."),
            ("Could spending more on one expense help?", "Forecasts > Plan your next move", [
                ("Choose your goal", "Use the weekly service_orders forecast. Select Week starting, enter a positive Weekly goal and click Test extra spending. Enter the maximum extra CAD you would spend, not your total budget."),
                ("Choose an expense", "For the outcome and each expense choose Complete weekly totals (Monday dates). Name Option 1 Workshops. Select the same service-budget-allocation-weekly dataset, workshop_spend and date. To compare Partnerships, click Add spending option and use partner_spend."),
                ("Check the result", "Confirm the two statements and click Preview budget. Each row tests one expense while the others stay unchanged. Compare usual spend, extra spend, expected orders and the gain range. Do not add the rows."),
                ("Decide what to test", "If there is a supported increase, click Create Decision. Review the expense, amount, goal and review date, then confirm. If no increase is suggested, read the reason; do not treat missing evidence as a reason to spend."),
            ], "This compares the cost of reaching a goal, not how to divide an existing budget."),
            ("Try a cash scenario or record a change", "Forecasts > Plan your next move", [
                ("Test a late receipt", "Click Test a cash scenario. Choose the payment schedule and columns for expected money in and out. Enter the starting cash. In Cash buffer and what-if changes, set Receipts arrive later (days), then click Preview cash plan."),
                ("Record a change you will try", "To act on the forecast without running a spending test, click Create a decision from this forecast. Enter what you will change, what result you want and a review date."),
                ("Save and follow up", "Click Create decision. You stay on Forecasts. Use Open decision to review the recorded action later."),
            ], "Cash planning needs payment dates. Forecast sales are not copied in as cash receipts."),
            ("Preview a weekly target report", "Weekly Reports > Report setup", [
                ("Add one dataset", "In Datasets and metrics, click Add dataset. Under Search datasets type weekly-shop-targets, then click the latest dated file. Set Date column to date and check orders and net_sales."),
                ("Enter both targets", "Under Weekly target (optional), set orders to At least 300 and net_sales to At least 9,300 CAD."),
                ("Run the preview", "In Weekly settings choose UTC under Reporting timezone. Check the last completed Monday-Sunday dates. Click Preview report. In Report preview, read Weekly targets."),
                ("Check your result", "With All rows, the sample week has 380 orders and CAD 11,780 in net sales. Both targets should show as met. Review daily coverage before drawing conclusions."),
            ], "One dataset is enough. Cross-dataset relationships need a second source; targets and coverage do not."),
            ("Test weekly report delivery", "Weekly Reports > Report setup", [
                ("Optionally add a second source", "Return to Report setup. Keep the targets. For a second source click Add dataset, search weekly-shop-operations, click the matching dated file, choose date and check staffing_cost."),
                ("Recalculate", "Click Preview report and confirm both sources have usable data for the completed week."),
                ("Save only in a test workspace", "Click Save changes to replace the current weekly setup. Saving can enable automatic email to the test workspace owner."),
                ("Check delivery separately", "Email workspace owner sends the saved report now when eligible. Scheduled email manages recipients, tests and delivery history. Skip sending in a real customer workspace."),
            ], "Saving changes does not immediately send the report. A preview does not change your saved schedule."),
            ("Set the email schedule and check a test", "Weekly Reports > Scheduled email", [
                ("Check the setup", "As the workspace owner or an approved agency owner, click Scheduled email. Under Report content, check the saved report name and reporting timezone."),
                ("Choose delivery preferences", "Under Additional recipients and delivery preferences, check Send automatically each week to schedule, or clear it to pause. Select Delivery day. Leave Additional email addresses empty for owner only."),
                ("Save and test", "After changing preferences, click Save email settings. Under Test email click Send test email only if everyone on the saved recipient list should receive it. It contains no report results."),
                ("Check what happened", "Look under Delivery history. Click Refresh delivery history and read the latest status before sending another test. Click Weekly Reports to return."),
            ], "The test email checks delivery. To send actual results, use Email workspace owner on an eligible saved weekly report."),
            ("Check the outcome of a test", "Decisions", [
                ("Open the recorded test", "Select the decision saved from your budget plan or analysis. Check what you planned to change and when you chose to review it."),
                ("Review the targets", "Track only the outcome, or track the action and outcome separately. Confirm which period and measure each target uses."),
                ("Review what happened", "On the review date, use Decisions or Action Needed. Check the actual result and whether evidence is missing."),
                ("Record the lesson", "Record and explain the outcome. Close when the review is complete. Archive preserves history."),
            ], "A preview or assessment doesn't close a decision."),
            ("Check a measured decision on review day", "Action Needed", [
                ("Find the review", "Choose Results ready or Review overdue. Open the decision from its card. If the queue is empty, open Decisions and select the original decision under Your decisions."),
                ("Check the action first", "Under Did you make the planned change?, expand Show the evidence. Check the metric, its starting value, the dates and what actually changed."),
                ("Check the result separately", "Under Did the result reach your target?, open Show the evidence. A change in spending can meet its target even when orders miss theirs."),
                ("Record the next action", "For a manual decision, use the prompted outcome and learning fields. For a measured decision, review any missing evidence before closing the existing record."),
            ], "Missing days are not zero. Hitting a target does not establish that the action caused the result."),
        ],
    },
    "source-formats": {
        "title": "Connections and source formats",
        "summary": "Every catalog source, file import formats and a safe database practice query.",
        "sample_setup": [
            ("File formats: choose one", "service-tickets.csv, service-tickets.xlsx, service-tickets.json or service-tickets.parquet"),
            ("Database practice without a connection", "service-tickets.csv"),
            ("Restaurant-format examples", "restaurant-k-format-example.csv or restaurant-o-format-example.csv"),
        ],
        "slides": [
            ("Connect an account safely", "Connections > Connection sources", [
                ("Choose the source", "Find the connector and click Add. A catalog example does not guarantee the connector is enabled for your workspace."),
                ("Set up the connection", "Open Configure added connections. Authorize only an account you can use, then select the account, resource or query requested."),
                ("Run a sync", "Click Sync now for normal sync. For specific dates, click Advanced date range, enter From and To within the displayed limits, then click Sync selected range."),
                ("Check the result", "Open Datasets from the sidebar. Find the imported dataset and check its dates and columns."),
            ], "The practice files represent exports. They do not demonstrate permissions or a live OAuth connection."),
            ("Add and inspect a file-format sample", "Datasets > Sample datasets > Connections and source formats", [
                ("Pick one format", "Find service-tickets.csv, service-tickets.xlsx, service-tickets.json or service-tickets.parquet. They contain the same rows."),
                ("Add the file", "Click Add to workspace next to the format you want. Wait for Added, then select the file in the dataset list below."),
                ("Choose the file and metric", "From the sidebar, open Business Analysis > Compare metrics > Build analysis. Click Add dataset and choose the file. Use Date column date and check tickets_quantity."),
                ("Compare a week", "In Analysis settings, set Start to 2024-01-01 and End to 2024-01-07. Set Group results by to daily, then click Preview analysis to see the daily counts."),
            ], "You only need one file for the exercise. A different format doesn't mean a different set of tickets."),
            ("Practise with a read-only database query", "Connections > Connection sources", [
                ("Choose your database type", "Click Add for your test PostgreSQL, MySQL or SQL Server source. Use Configure added connections for read-only access."),
                ("Prepare the test table", "Use practice_service_tickets with service_date, team and tickets_quantity, one row per date and team."),
                ("Run the query", "Use SELECT service_date AS date, team, tickets_quantity FROM practice_service_tickets. Keep credentials out of the query."),
                ("Inspect or skip the connection", "Open Datasets to inspect the results. If you don't have a test database, add service-tickets.csv from Sample datasets instead."),
            ], "Use the connector's actual availability and limits shown in the app."),
        ],
    },
}

# Catalog type -> (case, filename). The source appendix is generated from the
# registry and refuses to build if any current catalog source is unrepresented.
SOURCE_FILES = {
    "csv": ("source-formats", "service-tickets.csv"),
    "excel": ("source-formats", "service-tickets.xlsx"),
    "json": ("source-formats", "service-tickets.json"),
    "parquet": ("source-formats", "service-tickets.parquet"),
    "postgresql": ("source-formats", "postgresql.sql"),
    "mysql": ("source-formats", "mysql.sql"),
    "sql_server": ("source-formats", "sql-server.sql"),
    "google_analytics": ("commerce", "google-analytics-daily.csv"),
    "google_ads": ("commerce", "google-ads-daily.csv"),
    "google_search_console": ("commerce", "search-console-daily.csv"),
    "google_business_profile": ("storefront", "google-business-profile.csv"),
    "meta_ads": ("commerce", "meta-ads-daily.csv"),
    "shopify": ("commerce", "shopify-daily.csv"),
    "woocommerce": ("commerce", "woocommerce-daily.csv"),
    "square": ("storefront", "square-store-daily.csv"),
    "lightspeed": ("storefront", "lightspeed-r-lake-orders.csv"),
    "lightspeed_x": ("storefront", "lightspeed-x-north-orders.csv"),
    "lightspeed_k": ("source-formats", "restaurant-k-format-example.csv"),
    "lightspeed_o": ("source-formats", "restaurant-o-format-example.csv"),
    "stripe": ("finance", "stripe-payments.csv"),
    "quickbooks": ("finance", "quickbooks-product-margin.csv"),
    "freshbooks": ("finance", "freshbooks-expected-receipts.csv"),
    "sage": ("finance", "sage-expected-bills.csv"),
    "xero": ("finance", "xero-cash-schedule.csv"),
    "zoho_books": ("finance", "zoho-books-receipts.csv"),
    "hubspot": ("customers", "hubspot-enquiry-cohorts.csv"),
    "salesforce": ("customers", "salesforce-referral-cohorts.csv"),
}
