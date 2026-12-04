"""Reviewed customer-facing exercise instructions."""

GUIDES = {
    "start-here": {
        "title": "Decisionate product guide",
        "summary": "The complete guide to Decisionate, with exercises, sample data and a source index.",
        "slides": [
            ("Start with a business question", [
                ("Run a shop", "Open Physical shops to compare locations, check Google Business Profile activity, and assess a staffing change."),
                ("Run an online or mixed business", "Open Online and mixed sales for cross-dataset reports, timing and returns on spend."),
                ("Run a service business", "Open Customers and sales for repeat purchases, enquiry-to-sale conversion and matching products across systems."),
                ("Plan ahead", "Open Money and cash or Planning and weekly review to compare product margins, payment dates, spending options and weekly targets."),
            ], "Find the guides in Help & Support and the sample files in Datasets > Sample datasets."),
            ("Load only the files you need", [
                ("Open the sample list", "Click Datasets in the sidebar. On the Datasets page, click Sample datasets, then click the topic shown on your chapter's setup slide."),
                ("Add the required files", "Click Add to workspace beside each file listed for your exercise. When it is marked Added, find it in the dataset list below or select it in the analysis tool."),
                ("Check the file before analysis", "Confirm its date column, measures, units and row totals. Dates in most examples are fixed; enter the dates listed in each exercise."),
                ("Keep practice separate", "Use a test workspace if available. Don't combine samples with live data or email sample reports to customers. Delete imported samples from Datasets when done."),
            ], "Files are synthetic, not live credentials or connector exports. They are never added to a workspace automatically."),
            ("Take a result to a decision", [
                ("Understand the evidence", "Use a dashboard for monitoring, Compare metrics to investigate, and Weekly Reports to follow up on a fixed set of measures."),
                ("Record the action", "Choose Create decision from a supported result, or open Decisions. Name one action and set the review date."),
                ("Measure whether it helped", "Use Track two metric targets when you have a lever and an outcome, such as more staffed hours and fewer late orders."),
                ("Review and learn", "On the review date, check Decisions or Action Needed. Read both targets, record the outcome and note what you would change."),
            ], "A result becomes a decision when you record an action, not when you preview a chart."),
            ("Manage your workspace and account", [
                ("Settings", "Review workspace details, branding or a hosted portal, and member access. Invite only the people who should see your data."),
                ("Agency clients", "Use Client Workspaces to create and invite an owner or link an eligible existing workspace. Client access and sharing are separate from agency access."),
                ("Billing and privacy", "Owners manage plans in Billing. Account and deletion controls are in Settings, subject to workspace type and access."),
                ("Help and accessibility", "Browse the written Workflow guides or ask a product question in Ask Decisionate. For account-specific help, use Contact support without including secrets."),
            ], "Always check which workspace is selected before changing settings, inviting someone or sharing a report."),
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
            ("See how each location is performing", [
                ("Sample", "square-store-daily.csv: date, branch, orders, net_sales (CAD). Each row is one location on one day."),
                ("Select Metrics", "In General Business Overview, open Edit dashboard > Select Metrics. Add orders and net_sales. Filter branch to North Shop if you want one location."),
                ("Compare Groups", "Choose orders, then dimension branch. Select North Shop and Lake Shop. Use weekly Sum from 2026-01-01 to 2026-11-29."),
                ("Targets and sharing", "Select a target metric before setting its target. To share a read-only view, open Share, enter recipients and send. Manage shared links can stop one link."),
            ], "Use a single measure across groups. An indexed view compares movement, not CAD or order counts."),
            ("Compare local visibility with store activity", [
                ("Samples", "google-business-profile.csv (date, directions_clicks, call_clicks); lightspeed-x-north-orders.csv (date, orders)."),
                ("Multi-dataset report", "In Business Analysis > Compare metrics, add both datasets. Choose directions_clicks and orders. Use 2026-01-01 to 2026-11-29, grouped weekly."),
                ("Check the relationship", "Enable correlation, choose which metric leads, and preview. Read the shared week count, coefficient and observed lag. Try disabling correlation for an independent side-by-side view."),
                ("Keep the question honest", "Direction requests show interest in reaching the shop. They aren't recorded visits, orders or proof that the profile caused a purchase."),
            ], "Google Business Profile is useful for physical shops, not just websites."),
            ("Practice a seasonal forecast and anomaly checks", [
                ("Use one location", "In Forecasts, select square-store-daily.csv and orders. Choose date, branch = North Shop, Weekly and Sum."),
                ("Try seasonality", "Use up to 3 years of history and check Business has seasonal activity. Read the validation and basis before using it to plan staffing."),
                ("Check an unusual change", "In a Single dataset report, set weekly grouping, branch = North Shop and turn on anomaly detection. Review baseline coverage around October 2026."),
                ("Set up a recurring review", "See Planning and weekly review to track targets and configure the scheduled email. This is separate from your historical forecast and point-in-time report."),
            ], "Forecasts project past patterns; anomalies flag observations outside an expected range."),
            ("Did extra staffing help?", [
                ("Prepare evidence", "Add lightspeed-x-north-orders.csv and lightspeed-r-lake-orders.csv to a Multi-dataset report. Choose orders in both, Weekly / Sum, 2024-01-01 to 2026-11-29, with correlation enabled."),
                ("Record one action", "Preview, then Create decision. Record extra staffing at North Shop, with North Shop orders as the outcome. Lake Shop did not change staffing in the example."),
                ("Assess the change", "Open Business Analysis > Business impact. Pick that decision, enter 2026-03-02 and compare with Lake Shop orders. Explain why it was unaffected; select no known other changes for this exercise."),
                ("Review before saving", "Look for the estimated extra orders, how uncertain the estimate is and whether the checks passed. Save assessment to decision. It doesn't close the decision or prove cause and effect."),
            ], "Better-supported comparisons follow the same conditions but did not receive the change."),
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
            ("Build one-source and mixed-source reports", [
                ("Single dataset report", "Choose shopify-daily.csv or woocommerce-daily.csv. Pick orders and net_sales, date as the Date column and 2026-01-01 to 2026-11-29."),
                ("Multi-dataset report", "Add search-console-daily.csv and google-analytics-daily.csv. Compare clicks and sessions over the same dates with weekly totals."),
                ("Business question", "Try: Did search interest and organic traffic move together? For a summary without timing tests, clear Enable correlation analysis."),
                ("Review and share", "In Analysis preview, check coverage, read the chart in actual units or indexed, and save before emailing a read-only link where sharing is available."),
            ], "Search impressions, clicks, sessions and orders answer different questions. They aren't a matched funnel."),
            ("Read a relationship without overstating it", [
                ("Choose two measures", "Open Relationships. Try Search Console clicks and Google Analytics sessions. Start with weekly grouping, 30 minimum historical observations and the same date range."),
                ("Set direction", "If you have a reason for one metric to come first, put it first. Otherwise use automatic direction to explore and verify what was tested."),
                ("Read the result", "A positive coefficient means the measures tended to rise and fall together. Lag shows how many grouped periods separate them at the reported timing."),
                ("Save and recheck", "Save a useful definition and reopen it when more data arrives. Check overlap, coverage and the amount of variation before acting."),
            ], "A coefficient or lag describes a pattern, not who bought or what caused the change."),
            ("Compare recorded revenue per dollar spent", [
                ("Sample", "sales-by-channel.csv: date, channel, net_sales, spend and currency. Each sale is represented once under one consistent assignment rule."),
                ("Return on spend", "Choose Both in the same dataset, select the sample, dates 2026-01-01 to 2026-11-29, CAD, net_sales and spend, and show separate results by channel."),
                ("Confirm how sales were counted", "Choose Sales records with one channel per sale for this sample. Confirm dates, currency and no double-counting. Compare results and review revenue divided by spend."),
                ("For platform reports", "Try google-ads-daily.csv with conversions_value and cost. Select the platform-reported basis. meta-ads-daily.csv has spend and traffic, not assigned sales for this exercise."),
            ], "Recorded revenue per dollar isn't profit or additional sales caused by a channel."),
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
            ("How many customers make a second purchase?", [
                ("Sample", "square-customer-purchases.csv: date, customer_id and order_id. One row is one completed purchase."),
                ("Customer retention", "Map date, customer_id and order_id. Use 2025-01-01 to 2026-11-29 and a 60-day repeat window. Confirm the completed purchase records and choose Show results."),
                ("Read the results", "The rate covers only customers who had enough time to return. Look at the typical time to a second purchase among those who returned."),
                ("Put it to work", "Check the same cohort at 30 or 90 days. Choose a reasonable reminder to test, then record it in Decisions."),
            ], "First purchase means first seen within available history, not necessarily first-ever."),
            ("Where did enquiries stop turning into sales?", [
                ("Sample", "hubspot-enquiry-cohorts.csv: date, lead_source, enquiry_leads, quoted_leads and closed_orders. Salesforce referral cohorts are an alternate export for the same leads."),
                ("Sales conversion", "Choose 2026-01-01 to 2026-09-30. Map enquiry_leads, quoted_leads and closed_orders as the Enquiries, Quotes and Sales steps."),
                ("Compare like with like", "Use lead_source to separate Referral and Walk-in. Confirm each step counts the same group and uses the same follow-up window, then choose Show results."),
                ("Read the drop-off", "Check the largest drop between steps and the final conversion rate. Test one fix, such as faster quote follow-up."),
            ], "Do not use total visits and separate order totals as a matched funnel."),
            ("Match products, or join by date?", [
                ("Match products by SKU", "In Entity Matching, choose Products, then select square-product-lines.csv and shopify-product-lines.csv. Use sku, date and quantity or net_sales."),
                ("Save linked history", "Preview, inspect overlaps and unmatched products, and confirm only known matches. Save linked history and use it as one dataset in a Single dataset report."),
                ("Join by month to view measures together", "For a dashboard join, use Compare data and original dated datasets. Compare the aligned series; this doesn't match products or individuals."),
                ("Combine totals only when appropriate", "Add original online and store sales only if they are separate transactions, in the same currency, after refunds and discounts, without duplicates."),
            ], "Matching keeps source rows; joining aligns periods. Neither automatically deduplicates sales."),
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
            ("Which products or services leave more money?", [
                ("Sample", "quickbooks-product-margin.csv: date, product, net_sales, inventory_cost and fulfillment_cost, all CAD."),
                ("Set up Profitability", "Use 2026-01-01 to 2026-11-29. Select net_sales and the two cost columns. Show separate results by product, confirm the recorded figures, then Compare results."),
                ("Compare two views", "Money left shows the amount remaining after selected costs. Margin shows the share of revenue left. The largest percentage need not leave the most money."),
                ("Check what isn't included", "If you haven't included all relevant costs, don't call the result net profit. Don't add a total and its component columns."),
            ], "Separated sources can be combined only when dates, currencies and coverage match and each amount is counted once."),
            ("Try a late payment without changing the books", [
                ("Single schedule", "In Cash flow planning, pick xero-cash-schedule.csv. Use expected_payment_date, expected_revenue and expected_expenses."),
                ("Separate schedules", "Use freshbooks-expected-receipts.csv for money in and sage-expected-bills.csv for money out. zoho-books-receipts.csv is a substitute, not another source to add."),
                ("Try this setup", "Use 2026-11-30, 8 weeks, CA$2,000 starting cash and a CA$1,000 minimum. Delay receipts 7 days. Confirm the payment schedule, then choose Preview cash plan."),
                ("Read both schedules", "Check the first week below the cash buffer and the lowest closing cash. Money moves to its adjusted week, so a zero in one week doesn't mean the invoice disappeared."),
            ], "The plan uses dates and values you provide. It isn't a bank balance or spending instruction."),
            ("Reconcile sales, payments and costs", [
                ("Stripe practice", "Use stripe-payments.csv to compare amount_paid and processing_cost by week or month. The CSV uses major currency units, not minor-unit API amounts."),
                ("Commerce versus accounting", "A Shopify sale and its Stripe payment can describe the same money. Match or reconcile for a check; don't add them as separate revenue."),
                ("Multiple sources", "Use genuinely separate sources for locations or accounts. Set the right date and filter on each, and check cash versus invoice timing."),
                ("Save a supported comparison", "Save after preview. Use Create decision to record a price, cost or collection change worth reviewing."),
            ], "A business can be profitable and still be short of cash before customers pay."),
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
            ("Plan a different mix for a service business", [
                ("Use the current sample", "Add service-budget-weekly.csv from Planning and weekly review in Sample datasets. Choose its newest dated copy in Budget Planner."),
                ("Set the result and options", "Open Budget Planner. Choose service_orders as the result. Add workshop_spend and partner_spend from the same file as separate options. Use date and Weekly totals for all three."),
                ("Build the scenario", "Name the options Workshops and Partnerships. Enter CA$8,000 total, four weeks and the next Monday offered. With this sample, confirm the comparable spending and business context checks."),
                ("Preview", "Compare the recent mix against the suggested test. Both bars use the same total budget. Save a supported preview before creating a decision."),
            ], "If asked to confirm that same-source rows do not overlap, these are distinct spending columns, not the same metric counted twice."),
            ("What makes the suggested budget different?", [
                ("Gray bars", "The recent spend shares are applied to the budget you entered. That is what your plan looks like if you keep the recent mix."),
                ("Green bars", "The model chooses a different allocation inside your spending limits. It learns how results varied with each option and allows for diminishing returns and possible carryover."),
                ("20% is a rule", "The default rule keeps an option's spending near its recent level. It is a limit on how far the suggestion moves, not a measured performance improvement."),
                ("Estimated difference", "Read the estimated additional completed jobs and range. Check why the app may withhold a suggestion. Run a measured test; saving a plan doesn't change any spending."),
            ], "Budget Planner looks forward. Return on spend measures past recorded revenue per dollar."),
            ("Check whether the shop hit its weekly targets", [
                ("Use weekly-shop-targets.csv", "Add it from Planning and weekly review in Sample datasets. Its filename includes the latest completed Sunday. Add a fresh copy after the week changes."),
                ("Weekly Reports > Report setup", "Select orders and net_sales from the sample. Choose At least 300 orders and At least CA$9,300, or set your own. One dataset does not need relationship analysis."),
                ("Read the preview", "Check targets, the whole week and daily unusual changes. The example has a deliberately unusual Saturday; exact results depend on your selections."),
                ("Test delivery with two sources", "Add weekly-shop-operations.csv and select staffing_cost as a separate metric. Save after preview. In a test workspace, find Scheduled email for recipients, testing and delivery history."),
            ], "A target can be unassessed when selected data is incomplete; missing days aren't zero."),
            ("Follow the outcome, not just the plan", [
                ("Create decision after preview", "Choose a saved supported analysis, plan or report. Record what you'll change, an expected outcome, and a review date."),
                ("Choose one or two targets", "Track an outcome alone or track a change and outcome together. Use a measure for each, provide increase/decrease and an amount or percentage, and review their dates and baseline."),
                ("Check the review", "Open Decisions or Action Needed. Check what data actually arrived and whether each target was met. Late or incomplete evidence doesn't automatically mean the decision failed."),
                ("Record the outcome and lesson", "Confirm or explain the actual result, then close when ready. Archive preserves history; a preview or assessment does not close the decision."),
            ], "For the physical shop example, use Business impact to compare against the location that didn't make the change."),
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
            ("Connect an account or practice with an export", [
                ("Connections", "On Connection sources, find the source and choose Add. In Configure added connections, complete authorization and choose the account, resource or query."),
                ("Check access", "Use only an account you are allowed to connect. A catalog entry or synthetic export doesn't guarantee a connector is enabled for your workspace."),
                ("Run and verify", "Use Sync now or a supported date range, then check Datasets for date and column coverage. A connection can be authorized before data has arrived."),
                ("Use files when needed", "Under Datasets > Sample datasets, add one service-tickets file. The CSV, Excel, JSON and Parquet samples have the same rows; add only one per exercise."),
            ], "Sample uploads use none of your real accounts and do not demonstrate OAuth authorization."),
            ("Practice database connections with non-sensitive rows", [
                ("Set up a test database", "Use a test table named practice_service_tickets with service_date, team and tickets_quantity. Keep one row per date and team."),
                ("Query the right grain", "Use a read-only connection and run SELECT service_date AS date, team, tickets_quantity FROM practice_service_tickets."),
                ("Review returned fields", "date is the time field, team is a dimension and tickets_quantity is a count. Compare one team over time or group weekly for a workload view."),
                ("Skip the database when practising analysis", "Add service-tickets.csv from Sample datasets to practise without a database. Do not put credentials into a query, practice file or support chat."),
            ], "Use the connector's current availability and limits shown in the app."),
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
