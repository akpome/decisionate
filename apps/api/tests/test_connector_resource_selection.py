import unittest

from app.modules.datasets.services import connectors


class ConnectorResourceSelectionTests(unittest.TestCase):
    def test_missing_selection_uses_provider_default_but_empty_list_is_never_a_default(self):
        defaults = {
            "freshbooks": ["invoices"], "quickbooks": ["invoices"], "xero": ["invoices"],
            "zoho_books": ["invoices"], "sage": ["sales_invoices"], "salesforce": ["opportunities"],
            "hubspot": ["deals"], "lightspeed_x": None, "lightspeed_k": ["sales", "products"],
            "lightspeed_o": ["sales", "customers", "products"],
        }
        for provider, expected in defaults.items():
            with self.subTest(provider=provider):
                normalize = getattr(connectors, f"normalize_{provider}_resource_types")
                if expected is None:
                    with self.assertRaisesRegex(connectors.ConnectorUnavailable, "Select at least one"):
                        normalize({})
                else:
                    self.assertEqual(normalize({}), expected)
                with self.assertRaisesRegex(connectors.ConnectorUnavailable, "Select at least one"):
                    normalize({"resource_types": []})

    def test_accounting_connectors_accept_legacy_names_and_preserve_first_selected_order(self):
        for provider, alias, canonical, other in [
            ("sage", "Purchase-Bills", "purchase_invoices", "contacts"),
            ("xero", "PurchaseOrder", "purchase_orders", "payments"),
            ("quickbooks", "SalesReceipt", "sales_receipts", "estimates"),
            ("zoho_books", "CustomerPayment", "customer_payments", "invoices"),
        ]:
            with self.subTest(provider=provider):
                normalize = getattr(connectors, f"normalize_{provider}_resource_types")
                self.assertEqual(normalize({"resource_type": alias}), [canonical])
                self.assertEqual(normalize({"resource_types": f" {other},,{alias},{canonical} "}), [other, canonical])
                with self.assertRaisesRegex(connectors.ConnectorUnavailable, "unsupported resource: typo"):
                    normalize({"resource_types": [other, "typo"]})
                with self.assertRaisesRegex(connectors.ConnectorUnavailable, "Select at least one"):
                    normalize({"resource_types": "", "resource_type": alias})

    def test_crm_legacy_object_and_lightspeed_blank_entry_contracts(self):
        self.assertEqual(connectors.normalize_salesforce_resource_types({
            "resource_types": "", "object_type": "account", "resource_type": "lead",
        }), ["accounts"])
        self.assertEqual(connectors.normalize_hubspot_resource_types({
            "resource_types": "", "object_type": "contacts",
        }), ["contacts"])
        self.assertEqual(connectors.normalize_lightspeed_x_resource_types({"resource_types": "sale,,product"}), ["sales", "products"])
        for normalize in [connectors.normalize_lightspeed_k_resource_types, connectors.normalize_lightspeed_o_resource_types]:
            with self.assertRaisesRegex(connectors.ConnectorUnavailable, "unsupported resource"):
                normalize({"resource_types": "sales,,products"})
