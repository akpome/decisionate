"""Coherent, fictional SME source histories and reproducible analysis recipes.

All recorded sales, expenses and payments use CAD major units. These are
prepared exports, not claims about a provider's raw API schema. Fixed dates
keep the worked results reproducible after a customer imports the files.
"""

from dataclasses import dataclass
from datetime import date, timedelta
from random import Random
from math import sin, pi


END = date(2026, 12, 13)
START = END - timedelta(weeks=104, days=-1)
MONTH = dict(start="2026-11-16", end=str(END))
WEEK = dict(start="2026-12-07", end=str(END))
HISTORY = dict(start=str(START), end=str(END))
CAD = "CAD"


@dataclass(frozen=True)
class Pack:
    id: str
    title: str
    summary: str
    description: str
    files: tuple[tuple[str, str], ...]


PACKS = (
    Pack("online-retail", "Shopify + QuickBooks + Stripe + Google Ads",
         "An online homewares shop: advertising returns, costs, payments and future sales.",
         "Maple Home sells homewares online. Shopify records net sales; Stripe collects those same sales. QuickBooks cost exports exclude the Stripe fees and Google Ads costs, which are supplied separately.",
         (("maple-shopify-sales.csv", "Daily completed orders and net sales, after refunds/discounts and excluding tax."),
          ("maple-quickbooks-costs.csv", "Daily inventory, fulfillment and operating costs, plus their total; no ads or payment fees."),
          ("maple-stripe-payments.csv", "Daily net collections and processing fees; net after fees is not a bank payout."),
          ("maple-google-search.csv", "Daily performance for the Search campaign only."),
          ("maple-google-shopping.csv", "Daily performance for the Shopping campaign only; no overlap with Search."))),
    Pack("local-retail", "Lightspeed + QuickBooks + Google Business Profile + Google Ads (LIA)",
         "A local retailer: store demand, local visibility, advertising and contribution.",
         "Cedar Garden sells in one physical shop using Lightspeed Retail. Its Google Ads export contains Search and a separately identified Local inventory campaign. Profile actions are not visits or purchases. QuickBooks costs exclude Google Ads.",
         (("cedar-lightspeed-sales.csv", "Daily completed till orders and net sales for the one shop."),
          ("cedar-quickbooks-costs.csv", "Daily merchandise, staffing and operating costs, excluding ads."),
          ("cedar-google-profile.csv", "Prepared daily profile export: direction requests and call clicks in separate columns (pivoted from metric rows)."),
          ("cedar-google-ads.csv", "Daily campaign-level spend, impressions and clicks for Search and Local inventory."))),
    Pack("service-retail", "Square + Xero + Meta Ads",
         "A neighbourhood beauty studio: advertising, service margins, repeat clients and cash flow.",
         "Harbour Studio takes payment through Square. Its daily sales extract and purchase-detail extract describe the same completed sales: never add them together. Xero costs exclude Meta Ads; the separate cash schedule covers future expected payments only.",
         (("harbour-square-sales.csv", "Daily orders and net sales, excluding tax."),
          ("harbour-square-purchases.csv", "Completed purchase detail with synthetic customer and order IDs."),
          ("harbour-xero-costs.csv", "Daily supplies, staff, payment fees and operating costs, plus their total; no advertising."),
          ("harbour-meta-ads.csv", "Daily Meta campaign spend and platform-reported purchase value."),
          ("harbour-xero-cash-schedule.csv", "Eight weeks of future expected receipts and bills, not past sales."))),
)


def money(value):
    return round(value, 2)


def spread(total):
    """Allocate integer weekly orders/spending across seven complete days."""
    weights = (12, 12, 13, 14, 16, 18, 15)
    cumulative = 0
    allocated = 0
    for weight in weights:
        cumulative += weight
        boundary = total * cumulative // 100
        yield boundary - allocated
        allocated = boundary


def weeks():
    for i in range(104):
        yield i, [str(START + timedelta(weeks=i, days=d)) for d in range(7)]


def ad_row(day, campaign, spend, price=None, efficiency=None):
    row = dict(date=day, campaign_name=campaign, cost=spend, impressions=spend * 70,
               clicks=max(1, round(spend / 1.4)), currency=CAD)
    if price is not None:
        conversions = round(spend * efficiency / price)
        row.update(conversions=conversions, conversions_value=conversions * price)
    return row


def online_history():
    rng = Random(713)
    sales, costs, payments, search, shopping = [], [], [], [], []
    prior_search, prior_shopping = 500, 340
    for i, days in weeks():
        search_spend, shopping_spend = rng.randint(320, 820), rng.randint(180, 720)
        orders = round(35 + .17 * prior_search + .07 * prior_shopping + 8 * sin(i * 2 * pi / 52) + rng.randint(-3, 3))
        for day, count, search_cost, shopping_cost in zip(days, spread(orders), spread(search_spend), spread(shopping_spend)):
            revenue = count * 65
            fee = money(revenue * .029 + count * .30)
            sales.append(dict(date=day, orders=count, net_sales=revenue, currency=CAD))
            costs.append(dict(date=day, inventory_cost=count * 27, fulfillment_cost=count * 6,
                              operating_cost=90, total_cost=count * 33 + 90, currency=CAD))
            payments.append(dict(date=day, amount_paid=revenue, processing_cost=fee,
                                 net_paid_amount=money(revenue - fee), currency=CAD))
            search.append(ad_row(day, "Search", search_cost, 65, 4.3))
            shopping.append(ad_row(day, "Shopping", shopping_cost, 65, 2.6))
        prior_search, prior_shopping = search_spend, shopping_spend
    return sales, costs, payments, search, shopping


def local_history():
    rng = Random(972)
    sales, costs, profile, ads = [], [], [], []
    prior_local, prior_search = 450, 170
    for i, days in weeks():
        local_spend, search_spend = rng.randint(230, 650), rng.randint(100, 250)
        orders = round(190 + .25 * prior_local + .04 * prior_search + 25 * sin(i * 2 * pi / 52) + rng.randint(-9, 9))
        directions = round(60 + .10 * local_spend + rng.randint(-12, 12))
        if i >= 102:
            orders, directions = [(330, 90), (310, 135)][i - 102]
        for day, count, loc, search, direction, calls in zip(
                days, spread(orders), spread(local_spend), spread(search_spend), spread(directions), spread(rng.randint(25, 50))):
            sales.append(dict(date=day, orders=count, net_sales=count * 42, currency=CAD))
            costs.append(dict(date=day, inventory_cost=count * 23, staffing_cost=370,
                              operating_cost=210, currency=CAD))
            profile.append(dict(date=day, location_title="Cedar Garden", directions_clicks=direction, call_clicks=calls))
            ads.extend((ad_row(day, "Local inventory", loc), ad_row(day, "Search", search)))
        prior_local, prior_search = local_spend, search_spend
    return sales, costs, profile, ads


def service_history():
    rng = Random(401)
    sales, purchases, costs, ads, schedule = [], [], [], [], []
    customers = []
    order_id = 0
    for i, days in weeks():
        spend = rng.randint(150, 370)
        orders = rng.randint(65, 100) + round(8 * sin(i * 2 * pi / 52))
        for day, count, ad_cost in zip(days, spread(orders), spread(spend)):
            revenue = 0
            for _ in range(count):
                # Repeat clients draw from a recent pool, not a new customer
                # ID on every sale. IDs are fictional and carry no contact data.
                if customers and rng.random() < .58:
                    customer = rng.choice(customers[-180:])
                else:
                    customer = f"C-{len(customers) + 1:05}"
                    customers.append(customer)
                order_id += 1
                value = rng.choice((45, 65, 85, 110))
                revenue += value
                purchases.append(dict(date=day, customer_id=customer, order_id=f"S-{order_id:06}",
                                      net_sales=value, currency=CAD))
            sales.append(dict(date=day, orders=count, net_sales=revenue, currency=CAD))
            fee = money(revenue * .026 + count * .10)
            costs.append(dict(date=day, supplies_cost=count * 12, staffing_cost=350,
                              processing_cost=fee, operating_cost=115, total_cost=money(count * 12 + 465 + fee), currency=CAD))
            conversions = round(ad_cost * 3.1 / 65)
            ads.append(dict(date_start=day, campaign_name="Studio appointments", spend=ad_cost,
                            impressions=ad_cost * 90, clicks=max(1, round(ad_cost / 1.1)),
                            purchases=conversions, purchase_revenue=conversions * 65, currency=CAD))
    for i in range(8):
        day = END + timedelta(days=1, weeks=i)
        schedule.append(dict(expected_payment_date=str(day), expected_revenue=5300 + 150 * (i % 3),
                             expected_expenses=4750 + 100 * (i % 2), currency=CAD))
    return sales, purchases, costs, ads, schedule


def samples():
    return {pack.id: {name: rows for (name, _), rows in zip(pack.files, factory(), strict=True)}
            for pack, factory in zip(PACKS, (online_history, local_history, service_history), strict=True)}


@dataclass(frozen=True)
class Case:
    id: str
    question: str
    pack: str
    route: str
    files: tuple[str, ...]
    definition: dict
    steps: tuple[tuple[str, str], ...]
    next_step: str
    limit: str


def source(dataset_id, key, date_column="date", **extra):
    return dict(dataset_id=dataset_id, metric_key=key, date_column=date_column, **extra)


def item(name, revenue, *costs):
    return dict(name=name, revenue=revenue, costs=list(costs))


def financial(kind, items, *, return_view=None, platform=False):
    result = dict(kind=kind, date_range=MONTH, currency=CAD, amounts_confirmed=True, items=items)
    if kind == "return":
        result.update(return_view=return_view or "combined", revenue_basis="platform_reported" if platform else "assigned_sales")
    return result


def report(name, metrics, *, period=WEEK, outcome=None, inputs=(), filters=(), grain="weekly"):
    definition = dict(name=name, business_question=name, scope="multi" if len({m["dataset_id"] for m in metrics}) > 1 else "single",
                      metrics=[dict(m, aggregation="sum") for m in metrics], date_range=period, grain=grain,
                      include_relationships=bool(inputs), include_ai_analysis=False, dimension_filters=list(filters))
    if outcome:
        def ref(metric):
            return {key: metric[key] for key in ("dataset_id", "metric_key")}
        definition.update(relationship_roles=dict(outcome=ref(outcome), inputs=[ref(i) for i in inputs]),
                          lag=dict(enabled=True, maximum=4))
    return definition


ONLINE = tuple(name for name, _ in PACKS[0].files)
LOCAL = tuple(name for name, _ in PACKS[1].files)
SERVICE = tuple(name for name, _ in PACKS[2].files)
DATES = "Set From to 2026-11-16, To to 2026-12-13, Currency to CAD."
DETAILS = "For each source, open Dates and filters: use its date column and Daily totals. Confirm the records, then click "
RETURN_DETAILS = DETAILS + "Calculate return on spend."
PROFIT_DETAILS = DETAILS + "Calculate profitability."
FULL = "Set Start to 2024-12-16, End to 2026-12-13 and Group results by to weekly."


CASES = (
    Case("maple-campaigns", "Which Google Ads campaign returns more recorded sales per dollar?", PACKS[0].id, "/business-analysis/returns",
         (ONLINE[3], ONLINE[4]), financial("return", [item("Search", source(1, "conversions_value"), source(1, "cost")),
           item("Shopping", source(2, "conversions_value"), source(2, "cost"))], return_view="by_channel", platform=True),
         (("Choose Return by channel", "Business Analysis > Return on spend. Choose Return by channel and Revenue and spending in different datasets. " + DATES),
          ("Add Search and Shopping", "Name the first channel Search. Select maple-google-search.csv for both Revenue (conversions_value) and Spending (cost). Click Add channel; name Shopping and repeat with maple-google-shopping.csv."),
          ("Use platform-reported values", "Leave Each sale is credited to one channel using the same tracking method unchecked. " + RETURN_DETAILS),
          ("Check the results", "Compare Revenue / 1 CAD for each campaign. Do not count both campaign conversion values as actual store revenue.")),
         "Use the higher recorded ratio as a candidate for a controlled campaign test; verify the actual store margin before scaling.",
         "Google's reported conversion value is not independent, deduplicated Shopify sales or profit."),
    Case("maple-blended", "How much store revenue do we make per dollar of Google Ads spend?", PACKS[0].id, "/business-analysis/returns",
         (ONLINE[0], ONLINE[3], ONLINE[4]), financial("return", [item("Business", source(1, "net_sales"), source(2, "cost"), source(3, "cost"))]),
         (("Choose Combined return", "Business Analysis > Return on spend. Choose Combined return and Revenue and spending in different datasets. " + DATES),
          ("Choose actual revenue once", "Revenue dataset: maple-shopify-sales.csv; Revenue column: net_sales. Do not select the Stripe collections or Google conversion values as extra sales."),
          ("Add the two spend sources", "Choose maple-google-search.csv / cost. Click Add spending source, then choose maple-google-shopping.csv / cost. " + RETURN_DETAILS),
          ("Read the combined ratio", "Read recorded revenue per dollar in the Business row. Modeled revenue breakdown shows full estimated contributions and revenue not attributed to the two expenses. Both campaigns spend every week.")),
         "Track the same 4-week ratio alongside money left after costs; do not allocate Shopify revenue to individual campaigns from this total.",
         "Organic and returning-customer sales are included. This is blended efficiency, not incremental ad return."),
    Case("maple-profit", "Are Shopify sales leaving money after products, ads and Stripe fees?", PACKS[0].id, "/business-analysis/profitability",
        ONLINE, financial("profit", [item("Maple Home", source(1, "net_sales"), source(2, "total_cost"),
            source(3, "processing_cost"), source(4, "cost"), source(5, "cost"))]),
         (("Choose different datasets", "Business Analysis > Profitability. Choose Revenue and costs in different datasets. " + DATES),
          ("Set revenue and recorded costs", "Revenue: maple-shopify-sales.csv / net_sales. Cost: maple-quickbooks-costs.csv / total_cost (inventory, fulfillment and operating costs combined). Do not add the individual components again."),
          ("Include fees and advertising", "Add cost sources: maple-stripe-payments.csv / processing_cost; maple-google-search.csv / cost; maple-google-shopping.csv / cost. " + PROFIT_DETAILS),
          ("Read profit after selected costs", "Read Money left and Margin. Keep actual sales in the revenue column once.")),
         "Review whether a small ad test adds enough contribution to pay for its extra ad cost. Reconcile other overhead before treating this as final profit.",
         "The sample costs are non-overlapping; in real QuickBooks records, Stripe fees or ad invoices may already be included."),
    Case("maple-payments", "Why does the amount after Stripe fees differ from Shopify sales?", PACKS[0].id, "/business-analysis",
         (ONLINE[0], ONLINE[2]), report("Reconcile sales and Stripe collections", [source(1, "net_sales"), source(2, "amount_paid"), source(2, "processing_cost"), source(2, "net_paid_amount")], period=MONTH),
         (("Start a comparison", "Business Analysis > Performance Insights > Build analysis. Name the report Reconcile sales and Stripe collections."),
          ("Add sales and payment records", "Click Add dataset and choose maple-shopify-sales.csv, Date column date, check net_sales. Add maple-stripe-payments.csv, Date column date; check amount_paid, processing_cost and net_paid_amount."),
          ("Use the same time period", "Set Start to 2026-11-16, End to 2026-12-13 and Group results by to weekly. Keep All rows; leave outcome and inputs unassigned."),
          ("Read totals", "Click Preview analysis. Compare the four metric cards; net after fees = amount paid minus fees.")),
         "Match payment records to orders and payout statements when reconciling the bank; investigate unmatched collections before treating the gap as lost sales.",
         "Collections are assumed same-day in this exercise. Actual payouts can also differ because of taxes, timing, reserves and refunds."),
    Case("maple-forecast", "Which Google Ads spend could we test to improve Shopify revenue?", PACKS[0].id, "/business-analysis",
         (ONLINE[0], ONLINE[3], ONLINE[4]), report("Search and Shopping spend response", [source(1, "net_sales"), source(2, "cost"), source(3, "cost")],
          period=HISTORY, outcome=source(1, "net_sales"), inputs=(source(2, "cost"), source(3, "cost"))),
         (("Select the three datasets", "Business Analysis > Performance Insights > Build analysis. Add maple-shopify-sales.csv / net_sales, maple-google-search.csv / cost and maple-google-shopping.csv / cost. For each use date and All rows."),
          ("Assign roles", "Under Outcome / revenue metric choose Shopify net_sales. Under Input / expense metrics select both cost metrics. Include only spending that could directly affect the outcome."),
          ("Check timing", FULL + " Choose Spearman (rank-based), minimum 30 observations and maximum delay 4 weeks. Leave seasonal adjustment off. Click Preview analysis."),
          ("Review input evidence", "Open View input details. Modeled revenue breakdown shows each expense's full historical contribution and the remaining revenue, not organic sales. Review Next steps.")),
         "Use the supported historical input evidence to select a small, measured test, not to claim that a share of sales belongs to an ad. Compare actual net sales and costs after the lag.",
         "The regression describes predictive evidence, not a causal or transaction-level attribution. The synthetic histories deliberately contain lagged responses."),
    Case("cedar-profile", "More Google direction requests, but did more people buy in store?", PACKS[1].id, "/business-analysis",
         (LOCAL[0], LOCAL[2]), report("Store orders versus direction requests", [source(1, "orders"), source(2, "directions_clicks")], grain="daily"),
         (("Start a comparison", "Business Analysis > Performance Insights > Build analysis. Add cedar-lightspeed-sales.csv, use date and orders."),
          ("Select the profile measure", "Add cedar-google-profile.csv, choose date and directions_clicks. This prepared file has separate columns for profile actions; keep All rows. Do not sum calls and directions."),
          ("Review the final sample week", "Set Start to 2026-12-07 and End to 2026-12-13. Group results by daily for seven daily points and previous-week totals. Leave outcome and input roles unassigned."),
          ("Read each week's totals", "Click Preview analysis. Compare orders and profile direction requests with their previous-week values.")),
         "Check whether stock availability, hours or in-store conversion could be limiting sales. Review the next week's directions and orders separately before increasing ads.",
         "Direction requests are actions on the profile, not verified visits or unique customers. This comparison does not measure store conversion."),
    Case("cedar-ads", "What is our store revenue per dollar spent on Search and local inventory ads?", PACKS[1].id, "/business-analysis/returns",
         (LOCAL[0], LOCAL[3]), financial("return", [item("Business", source(1, "net_sales"), source(2, "cost"))]),
         (("Choose Combined return", "Business Analysis > Return on spend. Choose Combined return and Revenue and spending in different datasets. " + DATES),
          ("Use store sales", "Revenue: cedar-lightspeed-sales.csv / net_sales. Use date, Daily totals and All rows."),
          ("Use the actual campaign spending", "Spending: cedar-google-ads.csv / cost. Use date and Daily totals. Keep All rows to include Search and Local inventory. Confirm the records and click Calculate return on spend."),
          ("Read blended efficiency", "Compare recorded store revenue with total ad cost. Do not split store sales across campaigns without separately credited sales.")),
         "If the local inventory campaign is the only campaign in your account, include just that campaign's spend. For a test, compare changes in store sales and margin, not clicks alone.",
         "The exercise uses a named LIA campaign, not a special LIA connector or proof of ad-driven store visits."),
    Case("cedar-profit", "Is Cedar Garden making enough after stock, staffing and local advertising?", PACKS[1].id, "/business-analysis/profitability",
         (LOCAL[0], LOCAL[1], LOCAL[3]), financial("profit", [item("Cedar Garden", source(1, "net_sales"), source(2, "inventory_cost"),
          source(2, "staffing_cost"), source(2, "operating_cost"), source(3, "cost"))]),
         (("Choose different datasets", "Business Analysis > Profitability. Choose Revenue and costs in different datasets. " + DATES),
          ("Use sales and recorded costs", "Revenue: cedar-lightspeed-sales.csv / net_sales. Add cedar-quickbooks-costs.csv / inventory_cost, staffing_cost and operating_cost as separate Cost sources."),
          ("Include advertising once", "Click Add cost source and select cedar-google-ads.csv / cost, All rows. " + PROFIT_DETAILS),
          ("Read margin", "Compare Money left with revenue; do not interpret a high sales-per-ad-dollar ratio as profit.")),
         "Compare money left with the owner's required cash and profit targets; review staffing and stock availability before making cuts. Measure the incremental margin from an ad test.",
         "Only the costs listed here are deducted; real accounts may have other expenses, taxes or adjustments."),
    Case("cedar-forecast", "Could more local inventory ad spend lead to more Lightspeed orders?", PACKS[1].id, "/business-analysis",
         (LOCAL[0], LOCAL[3]), report("Local inventory spend versus till orders", [source(1, "orders"), source(2, "cost")], period=HISTORY,
          outcome=source(1, "orders"), inputs=(source(2, "cost"),), filters=(dict(dataset_id=2, column="campaign_name", values=["Local inventory"]),)),
         (("Add store and campaign data", "Business Analysis > Performance Insights > Build analysis. Add cedar-lightspeed-sales.csv / orders and cedar-google-ads.csv / cost, both with date."),
          ("Isolate the LIA campaign", "For the Ads dataset choose campaign_name under Dimension column, then Local inventory only. Assign Lightspeed orders as Outcome / revenue metric and Google Ads cost as Input / expense metrics."),
          ("Set timing", FULL + " Choose Spearman (rank-based), minimum 30 observations and maximum delay 4 weeks. Leave seasonal adjustment off. Click Preview analysis."),
          ("Review the response", "Read the relationship's strength, delay and timing validation. With one input, the report does not calculate a multi-input attribution split.")),
         "If the relationship is supported, consider a small 5% test on the isolated campaign, track orders over the observed delay, and check the added margin covers extra spend. Otherwise investigate first.",
         "Profile actions, clicks and orders do not identify which customers visited or purchased because of LIA."),
    Case("harbour-ads", "What does Meta report for each dollar spent on studio advertising?", PACKS[2].id, "/business-analysis/returns",
         (SERVICE[3],), dict(financial("return", [item("Meta", source(1, "purchase_revenue", "date_start"), source(1, "spend", "date_start"))], return_view="by_channel", platform=True), group_column="campaign_name"),
         (("Choose Return by channel", "Business Analysis > Return on spend. Choose Return by channel and Both in the same dataset. " + DATES),
          ("Choose the Meta file", "Dataset: harbour-meta-ads.csv. Set Revenue column to purchase_revenue, Spending column to spend, Show separate results for to campaign_name."),
          ("Check the basis", "Use date_start, Daily totals and All rows. Leave Each sale is credited to one channel using the same tracking method unchecked; confirm the record checks."),
          ("Read recorded return", "Click Calculate return on spend. Meta's reported purchase value is not Square's total sales.")),
         "Reconcile purchase tracking with actual Square records; test a small extra amount only after checking the margin on additional appointments.",
         "Reported conversion value depends on tracking and attribution; it is not a verified transaction-by-transaction link."),
    Case("harbour-blended", "How much actual Square revenue do we earn per dollar of Meta spend?", PACKS[2].id, "/business-analysis/returns",
         (SERVICE[0], SERVICE[3]), financial("return", [item("Business", source(1, "net_sales"), source(2, "spend", "date_start"))]),
         (("Choose Combined return", "Business Analysis > Return on spend. Choose Combined return and Revenue and spending in different datasets. " + DATES),
          ("Use actual revenue", "Revenue: harbour-square-sales.csv / net_sales; date and Daily totals. Do not also add the Square purchase-detail file."),
          ("Use advertising cost", "Spending: harbour-meta-ads.csv / spend; use date_start and Daily totals. Confirm the records and click Calculate return on spend."),
          ("Read the overall ratio", "The Business row uses all Square sales, including regular clients, and all Meta advertising expenditure.")),
         "Compare this metric with the platform-reported ratio, but do not use their difference to infer untracked ad sales. Check contribution after costs.",
         "This is a blended store-level measure; it cannot assign every Square sale to Meta."),
    Case("harbour-profit", "What is left after Xero costs and Meta advertising?", PACKS[2].id, "/business-analysis/profitability",
         (SERVICE[0], SERVICE[2], SERVICE[3]), financial("profit", [item("Harbour Studio", source(1, "net_sales"), source(2, "total_cost"),
          source(3, "spend", "date_start"))]),
         (("Choose different datasets", "Business Analysis > Profitability. Choose Revenue and costs in different datasets. " + DATES),
          ("Select sales and costs", "Revenue: harbour-square-sales.csv / net_sales. Cost: harbour-xero-costs.csv / total_cost, which already includes supplies, staff, processing fees and overhead."),
          ("Include advertising", "Add harbour-meta-ads.csv / spend as another cost source. Use date_start for Meta and date for other sources; choose Daily totals for all. Confirm and click Calculate profitability."),
          ("Read margin", "Check the total revenue, total costs and Money left; compare Margin with the return-on-spend report.")),
         "Track the additional appointments and direct costs of any new ad offer; compare extra contribution with its advertising cost and staff capacity.",
         "This sample excludes any costs not explicitly named; high revenue per ad dollar alone is not evidence of profitability."),
    Case("harbour-retention", "How many new Square clients come back within 60 days?", PACKS[2].id, "/business-analysis/retention",
         (SERVICE[1],), dict(kind="retention", source=dict(dataset_id=1, date_column="date"), customer_column="customer_id",
           order_column="order_id", return_days=60, date_range=HISTORY, amounts_confirmed=True),
         (("Choose the purchase detail", "Business Analysis > Customer retention. Under Purchase records choose One purchase dataset; select harbour-square-purchases.csv."),
          ("Map dates and IDs", "Choose date as Purchase date column, customer_id as Customer ID column and order_id as Purchase ID column."),
          ("Allow enough time", "Set First recorded purchases from to 2024-12-16, History through to 2026-12-13 and Time to buy again to 60 days. Keep All rows."),
          ("Read the eligible count", "Confirm completed, distinct purchases and click Show results. Compare Customers with enough follow-up, Bought again and Too early to tell.")),
         "Try a reminder or rebooking prompt in a randomly chosen group; compare 60-day repeat buying with an unchanged group only after follow-up is complete.",
         "First observed purchase is not necessarily a person's first-ever appointment. The sample IDs contain no personal information."),
    Case("harbour-cash", "Can we pay next week's bills if expected receipts arrive seven days late?", PACKS[2].id, "/business-analysis/cash-flow",
         (SERVICE[4],), dict(kind="cashflow", source=dict(dataset_id=1, date_column="expected_payment_date"), start_date="2026-12-14",
            weeks=8, currency=CAD, opening_balance=3500, reserve=1500, collection_delay_days=7, cost_change_percent=0,
            incoming_metric="expected_revenue", outgoing_metric="expected_expenses", amounts_confirmed=True),
         (("Choose the cash schedule", "Business Analysis > Cash flow planning. Choose Both in the same dataset and select harbour-xero-cash-schedule.csv."),
          ("Map the expected payments", "Set Expected payment date column to expected_payment_date, Expected money in to expected_revenue and Expected money out to expected_expenses."),
          ("Set the cash starting point", "Plan starts 2026-12-14; Plan length 8 weeks; Cash available at the start 3500; Currency CAD. Under Cash buffer and what-if changes enter Minimum cash to keep 1500 and Receipts arrive later 7 days. Leave both percentage adjustments at zero."),
          ("Compare both schedules", "Confirm records, click Preview cash plan and inspect the first week in Closing cash by week.")),
         "Bring forward confirmed receipts or arrange a buffer before bills fall due. Review the forecasted shortfall with the owner; do not count future invoices as available cash.",
         "This is a historical practice scenario with fictional opening cash and due dates; it does not check your bank or move money."),
)
