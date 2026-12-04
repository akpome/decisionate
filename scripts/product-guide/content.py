"""Reviewed customer-facing exercise instructions."""

SINGLE_REPORT = "Business Analysis > Compare metrics > Single dataset report > Build analysis"
MULTI_REPORT = "Business Analysis > Compare metrics > Multi-dataset report > Build analysis"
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
                ("Check the review details", "Confirm the action, expected outcome and review date. If you can measure both the action and result, track both metrics."),
                ("Check the actual result", "On the review date, open Decisions or Action Needed. Review the outcome and any missing or incomplete evidence."),
                ("Record the lesson", "Record what happened, its status and what you would do differently. Close the decision only when the review is complete."),
            ], "A preview is not a recorded decision. Start with a real or explicitly fictional practice action."),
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
        ],
        "slides": [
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
            ("Compare local visibility with store orders", MULTI_REPORT, [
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
            ("Check for unusual shop orders", SINGLE_REPORT, [
                ("Choose the source", "Under Dataset, select square-store-daily.csv. Set Date column to date and check orders. To check one shop, select branch under Dimension column and choose North Shop."),
                ("Set the period", "In Analysis settings, set Start to 2026-01-01 and End to 2026-11-29. Under Group results by, select weekly. Keep Detect unusual changes checked."),
                ("Run the check", "Click Preview analysis. In Analysis preview, find Anomaly detection and compare actual values with the expected range."),
                ("Review the baseline", "Check the baseline coverage around October 2026. Not assessed does not mean the week was normal."),
            ], "An unusual change is a reason to investigate, not an explanation of what happened."),
            ("Prepare a staffing report", MULTI_REPORT, [
                ("Add the two shops", "Click Add dataset for lightspeed-x-north-orders.csv and again for lightspeed-r-lake-orders.csv. On each dataset, set Date column to date and check orders."),
                ("Name the report and set the dates", "Enter Shop staffing check under Report name. In Analysis settings, set Start to 2024-01-01, End to 2026-11-29 and Group results by to weekly."),
                ("Run the preview", "Keep Enable correlation analysis checked and click Preview analysis. Check timing evidence and overlapping history."),
                ("Keep the evidence", "Click Save report. The next exercise uses the saved report to create a decision."),
            ], "Saving a report doesn't record a decision or confirm that a staffing change helped."),
            ("Create a staffing decision from the report", "Business Analysis > Compare metrics > Multi-dataset report > Saved reports", [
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
            ("Recorded return on spend", "sales-by-channel.csv"),
            ("Platform-reported return", "google-ads-daily.csv"),
        ],
        "slides": [
            ("Review sales from one source", SINGLE_REPORT, [
                ("Choose the source and metrics", "Under Dataset, select shopify-daily.csv or woocommerce-daily.csv. Under Date column, select date. Check orders and net_sales."),
                ("Set the report dates", "In Analysis settings, set Start to 2026-01-01 and End to 2026-11-29. Under Group results by, select weekly."),
                ("Run the report", "Click Preview analysis and compare the order and sales trends in Analysis preview."),
                ("Keep the report", "Use Save report to keep your result. Use Share link only if you want to send a read-only test copy."),
            ], "Orders and money use different units. An indexed chart compares how they move, not their actual amounts."),
            ("Compare search interest and web traffic", MULTI_REPORT, [
                ("Choose the sources", "Click Add dataset and select search-console-daily.csv. Repeat for google-analytics-daily.csv."),
                ("Map the metrics", "On the Search Console dataset, check clicks. On Google Analytics, check sessions. Set Date column to date for both."),
                ("Enter the question and dates", "Under Business question, enter: Did search clicks and site visits move together?\nIn Analysis settings, set Start to 2026-01-01 and End to 2026-11-29."),
                ("Run and read", "Under Group results by, select weekly, then click Preview analysis. Review both datasets' coverage. For a report without relationships, clear Enable correlation analysis and preview again."),
            ], "Search clicks and web sessions are not the same thing and cannot be used as a matched sales funnel."),
            ("Check a relationship between two metrics", "Relationships", [
                ("Set Dataset A", "Select search-console-daily.csv, choose date for Date column, and choose clicks for Metric."),
                ("Set Dataset B", "Select google-analytics-daily.csv. Use date and sessions."),
                ("Check the timing settings", "Set Group by to Weekly and leave Minimum historical observations at 30. Start with Automatic (recommended) for the direction."),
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
        ],
    },
    "customers": {
        "title": "Customers and sales",
        "summary": "Repeat purchases, sales conversion, product matching and dataset joins.",
        "sample_setup": [
            ("Customer retention", "square-customer-purchases.csv"),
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
                ("Map the steps", "Name the steps Enquiries, Quotes and Sales. Select enquiry_leads, quoted_leads and closed_orders for those steps, respectively."),
                ("Run and read", "Confirm each step counts the same people over the same follow-up window, then click Show results. Review the largest drop-off."),
            ], "Independent website visits and shop orders don't form a matched funnel."),
            ("Match shop and online products by SKU", "Entity Matching > Choose source datasets", [
                ("Choose the sources", "Set Entity type to Products and select square-product-lines.csv and shopify-product-lines.csv."),
                ("Map the identity fields", "For both files, choose sku as the identity and date as Record date column. Select quantity or net_sales under Metrics for analysis."),
                ("Check the matches", "Click Preview matches. Inspect overlaps and unmatched products. Confirm only groups you know are the same entity."),
                ("Save linked history", "Click Save linked history. Find the linked dataset in Datasets and select it as one source in a Single dataset report."),
            ], "Matching preserves source rows. It doesn't automatically deduplicate sales."),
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
                ("Choose the money columns", "Set Revenue column to net_sales. Add inventory_cost and fulfillment_cost as separate costs."),
                ("Choose how to group and run", "Set Show separate results for to product. Confirm the recorded figures and click Compare results."),
                ("Read the two measures", "Money left is the amount after selected costs. Margin is the share of revenue left. The product with the best margin may not leave the most money."),
            ], "Don't count a total and its components together. Money left after selected costs isn't automatically net profit."),
            ("Build a cash plan from one schedule", "Business Analysis > Cash flow planning", [
                ("Choose the layout", "Select Both in the same dataset and choose xero-cash-schedule.csv as Payment schedule dataset."),
                ("Map the payment fields", "Use expected_payment_date, expected_revenue for Expected money in and expected_expenses for Expected money out."),
                ("Enter the starting values", "Set Plan starts to 2026-11-30, Plan length to 8 weeks, Cash available at the start to 2,000 and Currency to CAD."),
                ("Try a late payment", "Open Cash buffer and what-if changes. Set Minimum cash to keep to 1,000 and Receipts arrive later (days) to 7. Confirm records and click Preview cash plan."),
            ], "Compare the original and adjusted balances. The plan doesn't verify cash at your bank or move money."),
            ("Build a cash plan from two schedules", "Business Analysis > Cash flow planning", [
                ("Choose the layout", "Select Incoming and outgoing payments in different datasets. Under Currency, select CAD."),
                ("Choose Money in", "Select freshbooks-expected-receipts.csv and use expected_payment_date and expected_revenue. Zoho Books can replace FreshBooks, not be added to it."),
                ("Choose Money out", "Select sage-expected-bills.csv and use expected_payment_date and expected_expenses."),
                ("Set the starting values", "Set Plan starts to 2026-11-30, Plan length to 8 weeks and Cash available at the start to 2,000. Under Cash buffer and what-if changes, set Minimum cash to keep to 1,000."),
            ], "Confirm the records and click Preview cash plan. Compare the lowest closing balance with your cash buffer."),
            ("Review collected payments and fees", SINGLE_REPORT, [
                ("Choose the payment source", "Under Dataset, select stripe-payments.csv. Under Date column, select date. Check amount_paid and processing_cost."),
                ("Set the period", "In Analysis settings, set Start to 2026-01-01 and End to 2026-11-29. Under Group results by, select monthly."),
                ("Run the report", "Click Preview analysis. Compare payments and fees for the same month."),
                ("Check currency and overlap", "Amounts in this file are in CAD, not cents. A Stripe payment may cover a sale already in a commerce export."),
            ], "Reconcile two records for the same transaction; don't add them as if they were two sales."),
        ],
    },
    "planning": {
        "title": "Planning and weekly review",
        "summary": "Budget Planner, weekly KPI targets, and tracking decision outcomes.",
        "rolling": ["service-budget-weekly.csv", "weekly-shop-targets.csv", "weekly-shop-operations.csv"],
        "sample_setup": [
            ("Budget Planner", "service-budget-weekly.csv"),
            ("Weekly targets", "weekly-shop-targets.csv"),
            ("Weekly delivery test", "weekly-shop-targets.csv and weekly-shop-operations.csv"),
        ],
        "sample_note": "The imported filenames include the week-ending date. Select the most recent copy in your analysis.",
        "slides": [
            ("Set up a four-week service budget", "Budget Planner > Set up budget", [
                ("Enter the budget", "Choose CA$8,000 as Total budget, CAD as Currency and 4 as Planning weeks. Pick the next Monday offered for Starts on Monday."),
                ("Choose the result", "Under Result to improve, select the newest dated service-budget-weekly dataset. Set Result metric to service_orders."),
                ("Add two spending options", "Use the same dataset. Name them Workshops and Partnerships and choose workshop_spend and partner_spend. Use date and Complete weekly totals (Monday dates) for all."),
                ("Confirm and preview", "Confirm the checks about comparable spending and business context. Click Preview budget."),
            ], "Budget Planner needs enough recent matching history. Add a current copy of the sample if the week has changed."),
            ("Read and save a budget proposal", "Budget Planner > Results", [
                ("Open a result", "Preview a budget first, or reopen one in Saved plans. Check that the two mixes use the same total budget."),
                ("Read the bars and estimate", "Gray keeps the recent spending mix. Green shows the suggested test. Check estimated additional results and the model range."),
                ("Review the limit", "The 20% rule limits movement from recent spending. It isn't a measured performance improvement."),
                ("Save or make a decision", "Click Save plan to keep a supported proposal. Choose Create Decision only when you want to record a test."),
            ], "This is a budget to test, not a guarantee. Decisionate does not change your spending."),
            ("Preview a weekly target report", "Weekly Reports > Report setup", [
                ("Choose the latest sample", "In Datasets and metrics, find the newest dated weekly-shop-targets file. Set Date column to date, then check orders and net_sales on that file."),
                ("Enter both targets", "Under Weekly target (optional), set orders to At least 300 and net_sales to At least 9,300 CAD."),
                ("Run the preview", "Click Preview report. In Report preview, check Weekly targets for met, missed or not assessed."),
                ("Check the rest of the report", "Review coverage for each day and check daily and whole-week changes. A match with the target counts as met."),
            ], "A target can be unassessed when selected data is incomplete; missing days aren't zero."),
            ("Test weekly report delivery", "Weekly Reports > Report setup", [
                ("Choose two sources", "Keep the latest weekly-shop-targets selections. In Datasets and metrics, find the latest weekly-shop-operations file, set Date column to date and check staffing_cost."),
                ("Recalculate", "Click Preview report and confirm both sources have usable data for the completed week."),
                ("Save only in a test workspace", "Click Save changes to replace the current weekly setup. Saving can enable automatic email to the test workspace owner."),
                ("Open delivery settings", "Click Scheduled email to check additional recipients or review delivery history. Send a test only to an address you control."),
            ], "Saving changes does not immediately send the report. A preview does not change your saved schedule."),
            ("Check the outcome of a test", "Decisions", [
                ("Open the recorded test", "Select the decision saved from your budget plan or analysis. Check what you planned to change and when you chose to review it."),
                ("Review the targets", "Track only the outcome, or track the action and outcome separately. Confirm which period and measure each target uses."),
                ("Review what happened", "On the review date, use Decisions or Action Needed. Check the actual result and whether evidence is missing."),
                ("Record the lesson", "Record and explain the outcome. Close when the review is complete. Archive preserves history."),
            ], "A preview or assessment doesn't close a decision."),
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
                ("Run a sync", "Use Sync now or choose a supported date range. Authorization alone does not mean data has arrived."),
                ("Check the result", "Open Datasets from the sidebar. Find the imported dataset and check its dates and columns."),
            ], "The practice files represent exports. They do not demonstrate permissions or a live OAuth connection."),
            ("Add and inspect a file-format sample", "Datasets > Sample datasets > Connections and source formats", [
                ("Pick one format", "Find service-tickets.csv, service-tickets.xlsx, service-tickets.json or service-tickets.parquet. They contain the same rows."),
                ("Add the file", "Click Add to workspace next to the format you want. Wait for Added, then select the file in the dataset list below."),
                ("Choose the file and metric", "From the sidebar, open Business Analysis > Compare metrics > Single dataset report > Build analysis. Under Dataset, select the file. Use Date column date and check tickets_quantity."),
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
