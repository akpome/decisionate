"""Regression contracts for the connected-business datasets and published guides."""

import json
import re
import subprocess
import unittest
from zipfile import ZipFile

import pandas as pd

from build import ASSETS, MANIFEST, SAMPLES_URL
from business_guides import ARTICLE, SETUP_SCREENS
from business_packs import CASES, PACKS, ONLINE, LOCAL, SERVICE, START, END
from business_results import answer, next_step, solve


def normalized(text):
    return " ".join(text.split())


def pdf_text(text):
    # Impress may omit a wrap hyphen from the searchable text layer.
    return re.sub(r"[-\s]+", "", text)


class ConnectedBusinessPacksTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.library = json.loads(MANIFEST.read_text())["businessPacks"]
        cls.frames = {}
        for entry in cls.library:
            with ZipFile(ASSETS / entry["samples"]) as archive:
                rows = {}
                for name in entry["files"]:
                    raw = (ASSETS / name).read_bytes()
                    if raw != archive.read(name):
                        raise AssertionError(f"ZIP and workspace import differ: {name}")
                    rows[name] = pd.read_csv(ASSETS / name, keep_default_na=False)
                cls.frames[entry["id"]] = rows

    def test_consistent_business_histories(self):
        self.assertEqual([entry["id"] for entry in self.library], [pack.id for pack in PACKS])
        for pack in PACKS:
            records = self.frames[pack.id]
            self.assertEqual(set(records), {name for name, _ in pack.files})
            for name, frame in records.items():
                if name.endswith("cash-schedule.csv"):
                    self.assertEqual(len(frame), 8)
                    self.assertGreater(frame.expected_payment_date.min(), str(END))
                    continue
                day = "date_start" if "date_start" in frame else "date"
                self.assertEqual((frame[day].min(), frame[day].max()), (str(START), str(END)))
                self.assertEqual(frame[day].nunique(), 728)
                if "currency" in frame:
                    self.assertEqual(set(frame.currency), {"CAD"})
        maple = self.frames[PACKS[0].id]
        sales, costs, stripe, search, shopping = [maple[name] for name in ONLINE]
        self.assertTrue(sales.net_sales.equals(stripe.amount_paid))
        pd.testing.assert_series_equal((stripe.amount_paid - stripe.processing_cost).round(2), stripe.net_paid_amount, check_names=False)
        pd.testing.assert_series_equal(costs.total_cost, costs.inventory_cost + costs.fulfillment_cost + costs.operating_cost, check_names=False)
        self.assertTrue(set(search.campaign_name).isdisjoint(shopping.campaign_name))
        cedar = self.frames[PACKS[1].id]
        self.assertEqual(set(cedar[LOCAL[3]].campaign_name), {"Local inventory", "Search"})
        self.assertFalse(cedar[LOCAL[3]].duplicated(["date", "campaign_name"]).any())
        harbour = self.frames[PACKS[2].id]
        sales, purchases, costs = [harbour[name] for name in SERVICE[:3]]
        self.assertTrue(purchases.order_id.is_unique)
        totals = purchases.groupby("date").net_sales.agg(["size", "sum"])
        pd.testing.assert_series_equal(totals["sum"], sales.set_index("date").net_sales, check_names=False)
        pd.testing.assert_series_equal(totals["size"], sales.set_index("date").orders, check_names=False)
        pd.testing.assert_series_equal(costs.total_cost, (costs.supplies_cost + costs.staffing_cost + costs.processing_cost + costs.operating_cost).round(2), check_names=False)

    def test_every_worked_answer_from_published_csvs(self):
        article = normalized(ARTICLE.read_text())
        for entry in self.library:
            path = ASSETS / entry["pdf"]
            info = subprocess.check_output(["pdfinfo", str(path)], text=True)
            self.assertRegex(info, rf"(?m)^Pages:\s+{entry['pageCount']}$")
            self.assertIn(SAMPLES_URL, subprocess.check_output(["pdfinfo", "-url", str(path)], text=True))
            document = pdf_text(subprocess.check_output(["pdftotext", str(path), "-"], text=True))
            cases = [case for case in CASES if case.pack == entry["id"]]
            self.assertEqual(entry["pageCount"], 5 + 2 * len(cases) + sum(case.id in SETUP_SCREENS for case in cases) + 3 * int(entry["id"] == "online-retail"))
            for case in cases:
                with self.subTest(case=case.id):
                    rows = {name: frame.to_dict("records") for name, frame in self.frames[entry["id"]].items()}
                    result = solve(case, rows)
                    expected = normalized(answer(case, result))
                    action = normalized(next_step(case, result))
                    self.assertTrue(pdf_text(expected) in document, expected)
                    self.assertTrue(pdf_text(action) in document, action)
                    self.assertIn("Sample answer: " + expected, article)
                    self.assertIn("Next step: " + action, article)
                    if case.id in ("maple-blended", "cedar-ads"):
                        breakdown = result["revenue_breakdown"]
                        self.assertEqual(breakdown["basis"], "modeled_components")
                        self.assertAlmostEqual(sum(row["amount"] for row in breakdown["expenses"]) +
                                               breakdown["unallocated"]["amount"], breakdown["observed"])
                        if case.id == "maple-blended":
                            for name in ("maple-google-search.csv", "maple-google-shopping.csv"):
                                self.assertGreater(self.frames[entry["id"]][name]["cost"].min(), 0)
                            self.assertEqual([round(row["amount"], 2) for row in breakdown["expenses"]], [21319.55, 6683.10])
                    if case.id == "maple-forecast":
                        model = result["outcome_forecast"]["regression"]
                        self.assertEqual(model["status"], "ready")
                        self.assertEqual(model["spending_shift"]["status"], "ready")
                        self.assertAlmostEqual(sum(m["share"] for m in model["inputs"]), 100)
                        breakdown = model["revenue_breakdown"]
                        self.assertEqual(breakdown["status"], "ready")
                        self.assertEqual(breakdown["basis"], "modeled_components")
                        self.assertAlmostEqual(sum(row["percent"] for row in breakdown["expenses"]) + breakdown["unallocated"]["percent"], 100)
                    if case.id == "cedar-forecast":
                        finding, = result["findings"]
                        self.assertEqual((finding["lag"], finding["timing_validation"]["status"]), (1, "supported"))
                        self.assertGreater(finding["coefficient"], .8)
                    if case.id == "cedar-profile":
                        self.assertEqual([metric["value"] for metric in result["metrics"]], [310, 135])


if __name__ == "__main__":
    unittest.main(verbosity=2)
