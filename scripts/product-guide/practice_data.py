"""Fictional, account-free practice data. No production inputs."""

from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from math import cos, log1p, pi, sin
from random import Random
from zoneinfo import ZoneInfo


DAY = timedelta(days=1)
WEEK = timedelta(days=7)
HISTORY_START = date(2024, 1, 1)
HISTORY_END = date(2026, 11, 29)
CHANGE_DATE = date(2026, 3, 2)
MONDAY_ANCHOR = HISTORY_END + DAY


def days(start=HISTORY_START, end=HISTORY_END):
    return (start + n * DAY for n in range((end - start).days + 1))


def money(value):
    return round(value, 2)


def sync_examples():
    halifax = ZoneInfo("America/Halifax")
    records = []
    for month in range(1, 13):
        local = datetime(2026, month, 12, 8, tzinfo=halifax)
        records.append(dict(date=local.date(), time_zone=halifax.key,
                            local_time=local.strftime("%H:%M"), utc_time=local.astimezone(timezone.utc).strftime("%H:%M"),
                            records_imported=100 + month))
    return records


def store():
    rng = Random(310)
    sales, local, staffed, comparison = [], [], [], []
    for n, day in enumerate(days()):
        season = cos(2 * pi * (day.timetuple().tm_yday - 345) / 365.25)
        weekend = day.weekday() >= 5
        weather = rng.gauss(0, 3)
        east_orders = max(6, round(38 + .01 * n + 7 * season + 11 * weekend + weather))
        west_orders = round(7 + .85 * east_orders + rng.gauss(0, 1.2) + 8 * (day >= CHANGE_DATE))
        west_orders += 18 * (day == date(2026, 10, 17))
        for branch, count, average in (("North Shop", west_orders, 32), ("Lake Shop", east_orders, 29)):
            sales.append(dict(date=day, branch=branch, orders=count, net_sales=money(count * average), currency="CAD"))
        staffed.append(dict(date=day, orders=west_orders))
        comparison.append(dict(date=day, orders=east_orders))
        local.append(dict(
            date=day, location="North Shop", profile_impressions=west_orders * 6 + rng.randint(20, 60),
            directions_clicks=max(0, round(west_orders * .48 + rng.gauss(0, 4))),
            call_clicks=max(0, round(west_orders * .19 + rng.gauss(0, 2))),
            website_clicks=max(0, round(west_orders * .6 + rng.gauss(0, 3))),
        ))
    return sales, local, staffed, comparison


def commerce():
    rng = Random(140)
    shopify, woo, search, traffic, meta, google, assigned = ([] for _ in range(7))
    for n, day in enumerate(days()):
        visits = round(260 + .16 * n + 28 * sin(n / 29) + rng.gauss(0, 25))
        orders = max(3, round(visits * .034 + rng.gauss(0, 2)))
        search.append(dict(date=day, query_group="non-brand", impressions=visits * 9, clicks=round(visits * .41)))
        traffic.append(dict(date=day, channel="Organic", sessions=visits, engaged_sessions=round(visits * .67)))
        shopify.append(dict(date=day, orders=orders, net_sales=money(orders * 58.5), currency="CAD"))
        woo.append(dict(date=day, orders=orders + 3, net_sales=money((orders + 3) * 24), currency="CAD"))
        for channel, series, cvr in (("Paid social", meta, 3.2), ("Search campaign", google, 4.4)):
            spend = rng.randint(100, 250)
            revenue = money(spend * (cvr + rng.uniform(-.65, .65)))
            assigned.append(dict(date=day, channel=channel, net_sales=revenue, spend=spend, currency="CAD"))
            if series is meta:
                series.append(dict(date_start=day, campaign_name="Winter collection", spend=spend, impressions=spend * 55, clicks=round(spend * 1.5), currency="CAD"))
            else:
                series.append(dict(date=day, campaign_name="Search campaign", cost=spend, impressions=spend * 38, clicks=round(spend * .95), conversions_value=revenue, currency="CAD"))
    return shopify, woo, search, traffic, meta, google, assigned


def staffing_study(comparison):
    """A known one-week response, with Lake Shop unaffected by the change."""
    rng = Random(967)
    staffing, north = [], []
    prior_hours = hours = 18
    for row in comparison:
        day = row["date"]
        if day.weekday() == 0:
            prior_hours, hours = hours, rng.randint(12, 24) + 12 * (day >= CHANGE_DATE)
        staffing.append(dict(date=day, staff_hours_quantity=hours))
        orders = round(10 + .90 * row["orders"] + .82 * (prior_hours - 18) + rng.gauss(0, .8))
        north.append(dict(date=day, orders=orders))
    return staffing, north


def service():
    rng = Random(109)
    funnel, purchases, physical, online = [], [], [], []
    for n, day in enumerate(days(date(2025, 1, 1))):
        for origin in ("Referral", "Walk-in"):
            leads = rng.randint(8, 24)
            quotes = round(leads * (.52 if origin == "Referral" else .37))
            funnel.append(dict(date=day, lead_source=origin, enquiry_leads=leads, quoted_leads=quotes, closed_orders=round(quotes * .61)))
        if n % 3 == 0:
            customer = f"C-{n:04}"
            purchases.append(dict(date=day, customer_id=customer, order_id=f"O-{n:04}-1", orders=1, net_sales=68, currency="CAD"))
            repeats = day + rng.randint(6, 85) * DAY
            if n % 4 and repeats <= HISTORY_END:
                purchases.append(dict(date=repeats, customer_id=customer, order_id=f"O-{n:04}-2", orders=1, net_sales=74, currency="CAD"))
        if n < 32:
            physical.append(dict(date=day, order_id=f"POS-{n:03}", sku=f"P-{n % 5:02}", product_name=f"Kitchen item {n % 5}", quantity=2 + n % 4, net_sales=40 + n, currency="CAD"))
            online.append(dict(date=day + DAY, order_id=f"WEB-{n:03}", sku=f"P-{n % 5 + 1:02}", product_name=f"Kitchen item {n % 5 + 1}", quantity=1 + n % 4, net_sales=28 + n, currency="CAD"))
    return funnel, sorted(purchases, key=lambda row: row["date"]), physical, online


def new_shop_purchases():
    """The same ten first-time shoppers before and after 30 days of follow-up."""
    # Day 30 counts as a repeat purchase, day 31 does not.
    return_days = {1: 10, 2: 15, 3: 20, 4: 25, 5: 30, 10: 31}
    purchases = []
    for number in range(1, 11):
        first = date(2026, 9, number)
        customer = f"SHOP-{number:02}"
        purchases.append(dict(date=first, customer_id=customer, order_id=f"{customer}-A", orders=1))
        if number in return_days:
            purchases.append(dict(date=first + return_days[number] * DAY, customer_id=customer, order_id=f"{customer}-B", orders=1))
    return sorted(purchases, key=lambda row: row["date"])


def finance():
    rng = Random(701)
    profit, receipts, bills, paid, stripe = [], [], [], [], []
    for n, day in enumerate(days(date(2026, 1, 1))):
        for product, qty, price, unit_cost in (("Repair service", 7, 110, 38), ("Starter kit", 11, 58, 41)):
            units = qty + rng.randint(-4, 4)
            profit.append(dict(date=day, product=product, quantity=units, net_sales=units * price, inventory_cost=units * unit_cost, fulfillment_cost=units * 5, currency="CAD"))
        if n % 7 == 0:
            stripe.append(dict(date=day, payment_id=f"PAY-{n:04}", amount_paid=money(580 + n * .71), processing_cost=money((580 + n * .71) * .026 + .3), currency="CAD"))
    for week, (cash_in, cash_out) in enumerate(zip([2600, 8400, 5400, 3100, 0, 2900, 3600, 4200],
                                                    [2500, 3100, 5700, 5100, 800, 2200, 2600, 3100])):
        day = date(2026, 11, 30) + week * WEEK
        receipts.append(dict(expected_payment_date=day + DAY, invoice_id=f"AR-{week:02}", expected_revenue=cash_in, currency="CAD"))
        bills.append(dict(expected_payment_date=day, bill_id=f"AP-{week:02}", expected_expenses=cash_out, currency="CAD"))
        paid.append(dict(date=day, expected_payment_date=day + DAY, expected_revenue=cash_in, expected_expenses=cash_out, currency="CAD"))
    return profit, receipts, bills, paid, stripe


def rolling():
    # Independent spend, diminishing returns, and small noise form a reproducible
    # supported example. The client shifts only the dates, by whole weeks.
    import numpy as np

    rng = np.random.default_rng(8)
    n = 148  # Below the rolling 3-year limit, above the 104-week evidence minimum.
    spend = rng.uniform(500, 1500, (n, 2))
    exposure = spend.copy()
    for i in range(1, n):
        exposure[i] += .3 * exposure[i - 1]
    values = 200 + np.log1p(exposure / 1000) @ [800, 200] + rng.normal(0, 5, n)
    budget = [dict(
        date=MONDAY_ANCHOR - (n - i) * WEEK,
        service_orders=round(values[i]),
        workshop_spend=money(spend[i, 0]),
        partner_spend=money(spend[i, 1]),
        currency="CAD",
    ) for i in range(n)]
    weekly, operations = [], []
    for i in range(7 * n):
        day = MONDAY_ANCHOR - (7 * n - i) * DAY
        count = round(44 + 9 * cos(2 * pi * i / 365.25) + 13 * (day.weekday() >= 5) + rng.normal(0, 3))
        if day == MONDAY_ANCHOR - 2 * DAY:
            count += 20
        weekly.append(dict(date=day, branch="North Shop", orders=count, net_sales=money(count * 31), currency="CAD"))
        operations.append(dict(date=day, branch="North Shop",
                               staffing_cost=300 + 120 * (day.weekday() >= 5) + 20 * (i % 4),
                               pickup_orders=max(0, round(count * .23)), currency="CAD"))
    return budget, weekly, operations


def weekly_shop(weekly):
    """Daily sales economics and twelve weeks of individual counter and web orders."""
    daily, store_lines, web_lines = [], [], []
    # Retain the full sales history for saved multi-week Performance Insights
    # reports. Keep the worked two-week costs and conversion counts unchanged.
    # The earlier synthetic costs are illustrative, not a causal ad-response model.
    for i, row in enumerate(weekly[:-14]):
        day, orders = row["date"], row["orders"]
        spend = round(165 + 50 * (day.weekday() >= 5) + 60 * (1 + sin(2 * pi * i / 53)) + 5 * (i % 7))
        unit_cost = 13 + (i // 112) % 3
        daily.append(dict(date=day, enquiry_leads=orders * 3 + 35 + i % 21,
                          orders=orders, net_sales=row["net_sales"], inventory_cost=orders * unit_cost,
                          ad_spend=spend, currency="CAD"))
    for i, row in enumerate(weekly[-14:]):
        day, orders = row["date"], row["orders"]
        spend = (200, 180, 210, 220, 240, 310, 240, 280, 290, 295, 320, 330, 390, 345)[i]
        # Each enquiry belongs to one daily cohort; each order closes one enquiry that day.
        daily.append(dict(date=day, enquiry_leads=(180 if i < 7 else 200) + (i % 7 - 3) * 8,
                          orders=orders, net_sales=row["net_sales"], inventory_cost=orders * (14 if i < 7 else 16),
                          ad_spend=spend, currency="CAD"))

    # Preserve the original mix in the latest two weeks and supply ten
    # earlier weeks for testing joins, merges and matches on the same sales.
    for i, row in enumerate(weekly[-84:], start=-70):
        day, orders = row["date"], row["orders"]
        online = round(orders * (.32 + .03 * (i % 4)))
        for channel, lines, count in (("POS", store_lines, orders - online), ("WEB", web_lines, online)):
            classic, seasonal = round(count * .45), round(count * .32)
            for sku, units in (("Classic", classic), ("Seasonal", seasonal), ("Mini", count - classic - seasonal)):
                for _ in range(units):
                    lines.append(dict(date=day, order_id=f"{channel}{len(lines) + 1:05}", sku=sku,
                                      quantity=1, net_sales=31, currency="CAD"))

    # A loyalty subset, not another source of sales. Include both complete
    # 30-day cohorts and newer customers whose return windows are still open.
    purchases = []
    for i, day in enumerate(days(HISTORY_END - 55 * DAY)):
        for member in range(10):
            customer = f"MEM{10 * i + member:04}"
            purchase = dict(date=day, customer_id=customer, order_id=customer + "A", orders=1)
            purchases.append(purchase)
            repeat = day + (7 + (i + member) % 17) * DAY
            if repeat <= HISTORY_END and member < (4 if day >= HISTORY_END - 36 * DAY else 3):
                purchases.append(dict(purchase, date=repeat, order_id=customer + "B"))
    # The filename identifies the Monday of the last completed week. These payments are future dates.
    cash = [dict(date=MONDAY_ANCHOR + n * WEEK, expected_revenue=incoming, expected_expenses=outgoing, currency="CAD")
            for n, (incoming, outgoing) in enumerate(((7800, 8500), (9200, 10500), (9600, 7700), (10200, 8600)), 1)]
    return {
        "weekly-shop-economics-history.csv": daily,
        "weekly-shop-members.csv": sorted(purchases, key=lambda row: row["date"]),
        "weekly-shop-counter.csv": store_lines,
        "weekly-shop-web.csv": web_lines,
        "weekly-shop-cash.csv": cash,
    }


def attribution_shop():
    """One fictional sales ledger and its separate, daily advertising costs."""
    rng = Random(168)
    sales, spending = [], []
    search_exposure = social_exposure = 0.
    previous_search = previous_social = 0
    for week in range(148):
        search, social = rng.randrange(50, 201), rng.randrange(40, 161)
        # Real zeroes, not missing reports. Earlier ads can still precede sales.
        if week % 32 in (1, 2, 3, 4):
            search = social = 0
        search_exposure = .4 * search + .6 * search_exposure
        social_exposure = .4 * social + .6 * social_exposure
        for day in range(7):
            stamp = MONDAY_ANCHOR - (148 - week) * WEEK + day * DAY
            # Most paid sales follow last week's ads, with a smaller ongoing response.
            paid_search = round(620 * log1p(previous_search / 100) + 224 * log1p(search_exposure / 100) * rng.uniform(.95, 1.05))
            paid_social = round(510 * log1p(previous_social / 80) + 126 * log1p(social_exposure / 80) * rng.uniform(.95, 1.05))
            organic = round(530 + 60 * sin(2 * pi * week / 52.18) + 45 * (day >= 5) + rng.gauss(0, 12))
            unknown = rng.randrange(50, 101)
            sales.append(dict(date=stamp, net_sales=paid_search + paid_social + organic + unknown,
                              paid_search_revenue=paid_search, paid_social_revenue=paid_social,
                              organic_search_revenue=organic, untracked_revenue=unknown, currency="CAD"))
            spending.append(dict(date=stamp, search_spend=search, social_spend=social, currency="CAD"))
        previous_search, previous_social = search, social
    return {"attribution-sales.csv": sales, "attribution-spend.csv": spending}


def spending_timing():
    """One fast response, one distributed response and a cost that follows sales."""
    rng = Random(781)
    search, social, results, costs = [], [], [], []
    last_sales = 1000
    for week in range(-4, 148):
        search.append(rng.randrange(40, 200))
        social.append(rng.randrange(30, 150))
        if week < 0:
            continue
        sales = 600 + 2 * search[-2] + sum(social[-5:-2]) + rng.randrange(-15, 16)
        for day in range(7):
            stamp = MONDAY_ANCHOR - (148 - week) * WEEK + day * DAY
            results.append(dict(date=stamp, net_sales=sales, currency="CAD"))
            costs.append(dict(date=stamp, search_spend=search[-1], social_spend=social[-1],
                              restock_spend=money(last_sales * .12), currency="CAD"))
        last_sales = sales
    return {"shop-sales-timing.csv": results, "shop-spending-timing.csv": costs}


def repair_shop_overtime():
    """One weekly expense, with changing spend and a diminishing return in completed jobs."""
    rng = Random(715)
    records = []
    for week in range(144):
        spend = rng.randrange(200, 601, 10)
        orders = 34 + 100 * log1p(spend / 400) + 4 * sin(2 * pi * week / 52.18) + rng.gauss(0, 1.5)
        records.append(dict(date=MONDAY_ANCHOR - (144 - week) * WEEK, service_orders=round(orders),
                            overtime_spend=spend, currency="CAD"))
    return records


def samples():
    sales, local, staffed, comparison = store()
    hours, staffing_orders = staffing_study(comparison)
    shopify, woo, search, traffic, meta, google, assigned = commerce()
    funnel, purchases, physical, online = service()
    profit, receipts, bills, cash, stripe = finance()
    budget, weekly, operations = rolling()
    # Two disjoint sales channels with a common fictional identity and distinct purchase IDs.
    member_purchases = [
        {"date": row["date"], "email": row["customer_id"].lower() + "@example.test",
         "order_id": row["order_id"], "net_sales": row["net_sales"], "currency": row["currency"]}
        for row in purchases
    ]
    restaurant = [dict(date=row["date"], cover_quantity=row["orders"] + 12, net_sales=row["orders"] * 31, currency="CAD") for row in comparison]
    return {
        "storefront": {
            # Two full Monday-Sunday weeks: 1,000 visits followed by 1,200.
            # Visits count entries, not unique people or purchases.
            "north-shop-door-counts.csv": [
                dict(date=day, store_visits=visits)
                for day, visits in zip(days(HISTORY_END - 13 * DAY, HISTORY_END),
                                       (120, 130, 130, 145, 155, 180, 140,
                                        140, 150, 150, 170, 190, 210, 190), strict=True)
            ],
            "square-store-daily.csv": sales,
            "google-business-profile.csv": local,
            "lightspeed-x-north-orders.csv": staffed,
            "north-shop-staff-hours.csv": hours,
            "north-shop-staffing-orders.csv": staffing_orders,
            "lightspeed-r-lake-orders.csv": comparison,
        },
        "commerce": {
            "shopify-daily.csv": shopify,
            "woocommerce-daily.csv": woo,
            "search-console-daily.csv": search,
            "google-analytics-daily.csv": traffic,
            "meta-ads-daily.csv": meta,
            "google-ads-daily.csv": google,
            "sales-by-channel.csv": assigned,
            "paid-social-sales.csv": [{k: r[k] for k in ("date", "net_sales", "currency")}
                                      for r in assigned if r["channel"] == "Paid social"],
            "paid-search-sales.csv": [{k: r[k] for k in ("date", "net_sales", "currency")}
                                       for r in assigned if r["channel"] == "Search campaign"],
        },
        "customers": {
            "square-customer-purchases.csv": purchases,
            "new-shop-purchases.csv": new_shop_purchases(),
            "store-member-purchases.csv": [r for r in member_purchases if r["order_id"].endswith("-1")],
            "web-member-purchases.csv": [r for r in member_purchases if r["order_id"].endswith("-2")],
            "hubspot-enquiry-cohorts.csv": funnel,
            "salesforce-referral-cohorts.csv": [row for row in funnel if row["lead_source"] == "Referral"],
            "square-product-lines.csv": physical,
            "shopify-product-lines.csv": online,
            # Same transactions as the standard Shopify export, with a known SKU alias.
            "shopify-product-sku-aliases.csv": [
                dict(row, sku="WEB-01", product_name="Kitchen item 1 (web)") if row["sku"] == "P-01" else row
                for row in online
            ],
        },
        "finance": {
            "quickbooks-product-margin.csv": profit,
            "freshbooks-expected-receipts.csv": receipts,
            "sage-expected-bills.csv": bills,
            "xero-cash-schedule.csv": cash,
            "zoho-books-receipts.csv": receipts,
            "stripe-payments.csv": stripe,
        },
        "source-formats": {
            "halifax-sync-times.csv": sync_examples(),
            "restaurant-k-format-example.csv": restaurant,
            "restaurant-o-format-example.csv": restaurant,
            "service-tickets.csv": [dict(date=row["date"], team="Service desk", tickets_quantity=row["orders"]) for row in comparison[:90]],
        },
    }, {"service-budget-allocation-weekly.csv": budget, "repair-shop-overtime-weekly.csv": repair_shop_overtime(),
        "weekly-shop-forecast.csv": [
            dict(date=weekly[i]["date"], orders=sum(day["orders"] for day in weekly[i:i+7]),
                 net_sales=money(sum(float(day["net_sales"]) for day in weekly[i:i+7])), currency="CAD")
            for i in range(0, len(weekly), 7)],
        "weekly-shop-targets.csv": weekly, "weekly-shop-operations.csv": operations,
        **spending_timing(), **weekly_shop(weekly), **attribution_shop()}
