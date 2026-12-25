"""Reviewed practice cases shared by the illustrated workbook and support answers."""

from dataclasses import dataclass


@dataclass(frozen=True)
class Case:
    question: str
    pack: str
    files: tuple[str, ...]
    tool: str
    steps: tuple[tuple[str, str], ...]
    answer: str
    next_step: str
    limit: str
    screen: str
    caption: str


CASES = (
    Case(
        "The shop felt busier. Did we actually sell more?", "storefront",
        ("north-shop-door-counts.csv", "lightspeed-x-north-orders.csv"), "Performance Insights",
        (
            ("Start a shop report", "Open Business Analysis > Performance Insights > Build analysis. Start a New report if needed. Name it North Shop traffic and enter the question above under Business question."),
            ("Add the door count", "Click Add dataset, search for north-shop-door-counts.csv and select it. Under Date column choose date. Check store_visits."),
            ("Add the till records", "Click Add dataset again. Select lightspeed-x-north-orders.csv, choose date and check orders. Leave both files unfiltered."),
            ("Compare two weeks", "Set Start to 2026-11-23 and End to 2026-11-29. Group results by weekly. Leave the correlation roles unassigned. Click Preview analysis and read the two metric cards and their previous-week values."),
        ),
        "Visits rose from 1,000 to 1,200 (+20%). Orders slipped from 447 to 442 (five fewer). More people came through the door, but the till did not record more orders.",
        "Before buying more foot traffic, ask the team about stockouts or queues that week. Check the next week's orders alongside visits.",
        "A door counter counts entries, not unique shoppers. These two files cannot tell you which visitors bought.",
        "report-traffic-orders", "The two metric cards compare visits and orders with the previous week.",
    ),
    Case(
        "Which ads brought in more sales for each dollar we spent?", "commerce",
        ("sales-by-channel.csv",), "Return on spend",
        (
            ("Open the comparison", "Open Business Analysis > Return on spend. Choose Return by channel and Both in the same dataset. Under Dataset, select sales-by-channel.csv."),
            ("Set the period", "Set From to 2026-01-01, To to 2026-11-29 and Currency to CAD. Use date as the Date column and Daily totals for the records."),
            ("Separate the channels", "Choose net_sales for Revenue column and spend for Spending column. Under Show separate results for choose channel, and keep all rows."),
            ("Use the sales records", "Check Each sale is credited to one channel using the same tracking method. Check the dates, currency and single-counting confirmation. Click Show results and read Revenue / 1 CAD."),
        ),
        "Search returned CAD 4.42 in recorded sales per CAD 1 spent; paid social returned CAD 3.23. For search, CAD 252,061.32 in assigned sales divided by CAD 57,064 in spending gives 4.42.",
        "Investigate search first for a small test. Check the costs of fulfilling those sales before moving the advertising budget.",
        "This is revenue, not profit or proof the ad caused the sale. Total store sales alone cannot rank channels.",
        "returns-results", "Compare sales per dollar, not the length of a spending bar.",
    ),
    Case(
        "Should I make room for more repairs or sell more starter kits?", "finance",
        ("quickbooks-product-margin.csv",), "Profitability",
        (
            ("Open the product comparison", "Open Business Analysis > Profitability. Choose Both in the same dataset. Under Dataset select quickbooks-product-margin.csv."),
            ("Use a common period", "Set From to 2026-01-01, To to 2026-11-29 and Currency to CAD. Choose date as the Date column and Daily totals for the records."),
            ("Count each cost once", "Set Revenue column to net_sales and Cost column to inventory_cost. Click Add another cost and select fulfillment_cost for Cost column 2."),
            ("Read money left by product", "Set Show separate results for to product. Keep all rows, confirm the figures and click Show results. Compare money left as well as margin."),
        ),
        "Repairs left CAD 156,847 after the two selected costs (60.91% of sales); starter kits left CAD 44,028 (20.69%). For repairs: CAD 257,510 in sales minus CAD 100,663 in costs.",
        "Check repair labour and technician availability before making room for more bookings. The larger amount makes repairs worth investigating, not automatically expanding.",
        "The sample does not measure profit per technician hour or subtract unselected overhead.",
        "profit-results", "Look at both the dollar amount left and its share of revenue.",
    ),
    Case(
        "Can we cover bills if customers pay a week late?", "finance",
        ("xero-cash-schedule.csv",), "Cash flow planning",
        (
            ("Choose the schedule", "Open Business Analysis > Cash flow planning. Choose Both in the same dataset. Under Payment schedule dataset select xero-cash-schedule.csv."),
            ("Map payments, not sales dates", "Choose expected_payment_date for Expected payment date column, expected_revenue for Expected money in and expected_expenses for Expected money out."),
            ("Set the starting cash", "Set Plan starts to 2026-11-30, Plan length to 8 weeks, Cash available at the start to 2000 and Currency to CAD. Open Cash buffer and what-if changes."),
            ("Stress-test the week", "Set Minimum cash to keep to 1000, Money in adjustment to 0%, Money out adjustment to 20% and Receipts arrive later to 7 days. Confirm the records, click Preview cash plan and inspect the first week."),
        ),
        "As scheduled, CAD 2,000 + 2,600 in - 2,500 out leaves CAD 2,100. With late receipts and higher bills, CAD 2,000 + 0 in - 3,000 out leaves minus CAD 1,000: CAD 2,000 below the buffer.",
        "Call about the earliest receipts before bills fall due. To isolate late payment alone, click Edit report, set Money out adjustment to 0%, confirm and preview again. The first week closes at minus CAD 500.",
        "Delaying a receipt moves it to a later date; it is not a lost sale. This scenario makes no bank transfer.",
        "cash-results", "Read across the first week; both scenarios start with the same cash.",
    ),
    Case(
        "Are enough first-time shoppers coming back within 60 days?", "customers",
        ("square-customer-purchases.csv",), "Customer retention",
        (
            ("Choose completed purchases", "Open Business Analysis > Customer retention. Under Purchase records choose One purchase dataset. Under Purchase dataset select square-customer-purchases.csv."),
            ("Identify people and sales separately", "Choose date for Purchase date column, customer_id for Customer ID column and order_id for Purchase ID column."),
            ("Give each buyer time to return", "Set First recorded purchases from to 2025-01-01, History through to 2026-11-29 and Time to buy again to 60 days. Leave the dimension filter on All rows."),
            ("Read and save the result", "Confirm that the purchases are complete and not duplicated. Click Show results. Check Too early to tell. Below the table, enter a Report name and click Save report. You can save even when everyone is still waiting."),
        ),
        "111 of 213 buyers with a full 60 days to return bought again (52.11%). Another 20 are too recent to judge. Counting them as lost would make repeat buying look worse.",
        "Use 52.11% as a starting point, not a pass mark. Try a reminder with one group and compare later groups only after each has had 60 days.",
        "First-time here means first seen in these records. The result does not show whether a reminder would cause a second purchase.",
        "retention-results", "Keep buyers who have not had 60 days out of the repeat-rate calculation.",
    ),
    Case(
        "Should my team follow up on new enquiries or chase old quotes?", "customers",
        ("hubspot-enquiry-cohorts.csv",), "Sales conversion",
        (
            ("Choose the sales pipeline", "Open Business Analysis > Sales conversion. Under Sales process dataset select hubspot-enquiry-cohorts.csv. Choose date and Daily counts."),
            ("Compare like with like", "Set From to 2026-08-01 and To to 2026-09-30. Under Show separate results for choose lead_source. Keep All rows under Dimension column."),
            ("Map the steps in order", "Name Step 1 Enquiries and choose enquiry_leads as its count. Name Step 2 Quotes and choose quoted_leads. Click Add step, name it Sales and choose closed_orders."),
            ("Compare the two periods", "Confirm the steps cover the same opportunities with the same follow-up time. Click Show results. Compare the final rate with Previous conversion, then check how many reached each step. Click Save report to keep it."),
        ),
        "From August to September, 505 of 1,923 enquiries became sales (26.26%). In June and July, 532 of 1,988 did (26.76%). Conversion fell 0.50 percentage points. The biggest loss came before the quote: only 850 enquiries reached that step.",
        "Start by reviewing a few enquiries that never received a quote. Check response time and whether the enquiries were a good fit before changing prices.",
        "The counts locate the drop. They do not identify its cause or prove that every missed quote could have become a sale.",
        "conversion-comparison", "Compare the number who bought with the previous period.",
    ),
    Case(
        "Did we hit both our order target and our sales target last week?", "planning",
        ("weekly-shop-targets.csv",), "Weekly Reports",
        (
            ("Save Performance Insights", "In Business Analysis > Performance Insights, add the newest weekly-shop-targets copy. Select date, orders and net_sales. Set the four completed weeks ending on the report Sunday. Under Weekly target (optional), enter 300 for orders and 9300 for net sales. Choose At least for both. Name it Weekly shop performance, preview and Save report."),
            ("Import the saved report", "Open Weekly Reports > Report setup. Select Performance Insights and choose Weekly shop performance under Saved reports. To change a goal, edit it in Performance Insights, save and select that report again."),
            ("Check the week", "New weekly setups detect your browser's time zone. For this sample, choose UTC under Reporting timezone. Match Last completed week to the Monday in the dataset name. If they differ, add the latest sample and update the saved report."),
            ("Read the result without sending it", "Click Preview report. In Report preview find Weekly targets and compare each actual with its target. You do not have to save the report or email anyone to do this exercise."),
        ),
        "The practice week finished with 380 orders against 300 and CAD 11,780 in net sales against CAD 9,300. Both targets were met: 80 orders and CAD 2,480 above target.",
        "Review both measures before changing the target. A shop could reach its order goal by discounting and still miss the sales goal.",
        "Previewing does not change delivery settings. Missing days in your own data are not zero-activity days.",
        "weekly-preview", "Compare the selected week's actuals with each target separately.",
    ),
    Case(
        "We sold more last week. Why did we keep less money?", "planning",
        ("weekly-shop-economics-history.csv",), "Weekly Reports",
        (
            ("Set the dates in both tools", "Use the latest copy. Set From to the Monday in the name and To to the following Sunday. Choose Both in the same dataset, date, Daily totals and CAD."),
            ("Save Profitability", "In Business Analysis > Profitability, keep All records combined under Show separate results for. Choose net_sales as revenue and inventory_cost as cost. Click Add another cost and choose ad_spend. Confirm, click Show results, then Save report."),
            ("Save Return on spend", "In Business Analysis > Return on spend, select Combined return. Use net_sales for revenue and ad_spend for spending. Confirm, click Show results, then Save report."),
            ("Preview the two results together", "In Weekly Reports > Report setup, select only Profitability and Return on spend. Choose the two saved setups, use UTC and click Preview report."),
        ),
        "Sales rose CAD 899. Inventory cost rose CAD 1,166 and ads cost CAD 650 more. That left CAD 3,450 after these costs, down CAD 917. Sales per ad dollar fell from 6.80 to 5.24.",
        "Check invoices: cost per box rose from CAD 14 to 16. Check other costs and campaign-level sales before raising or cutting ad spend.",
        "Total sales per ad dollar do not show which ads caused sales. Preview only in a practice workspace.",
        "weekly-tool-results", "Compare money left and sales per dollar for the same two weeks.",
    ),
    Case(
        "Are sales outside our paid channels all organic?", "planning",
        ("attribution-sales.csv", "attribution-spend.csv"), "Return on spend",
        (
            ("Choose the last full week", "Open Business Analysis > Return on spend. Choose Return by channel and Revenue and spending in different datasets. Set CAD. Check both files show the same Monday. Use that Monday for From and the following Sunday for To."),
            ("Pair sales with spend", "Name the first channel Search. Pair paid_search_revenue from the sales file with search_spend from the spend file. Click Add channel. Name it Social and pair paid_social_revenue with social_spend."),
            ("Include all revenue", "For this sample check Each sale is credited to one channel using the same tracking method. Click Add business-wide revenue total and choose net_sales from the sales file without a filter."),
            ("Compare the records", "Set date and Daily totals for each source. Confirm the record checks. Click Show results and read Recorded revenue breakdown."),
        ),
        "No. Of CAD 12,759 in sales, CAD 3,947 was not credited to Search or Social. The records identify CAD 3,388 as organic search. The other CAD 559 has no known source.",
        "Check tracking on the unassigned sales. Keep them separate from organic search until you know where they came from.",
        "Combined return uses a model to estimate differences associated with spending. It cannot identify the source of an untracked sale.",
        "attribution-recorded", "The balance includes organic search and untracked sales.",
    ),
)


def import_step(case, guides):
    filenames = " and ".join(case.files)
    action = "Click Add to workspace beside each file" if len(case.files) > 1 else "Click Add to workspace beside"
    separator = ": " if len(case.files) > 1 else " "
    return (f"Open Datasets > Sample datasets > {guides[case.pack]['title']}. "
            f"{action}{separator}{filenames}. Wait for Added.")
