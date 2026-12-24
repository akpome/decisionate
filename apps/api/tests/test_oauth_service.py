import hashlib
import hmac
import json
import os
import types
import unittest
from datetime import datetime, timedelta
from io import BytesIO
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlparse
from urllib.request import Request
from unittest.mock import patch

from cryptography.fernet import Fernet

from app.modules.oauth.service import (
    OAuthTokenExchangeError,
    build_authorization_url,
    build_token_request,
    build_woocommerce_authorization_url,
    create_pkce_challenge,
    decrypt_token,
    encrypt_token,
    exchange_code,
    get_meta_ads_ad_accounts,
    is_oauth_provider_configured,
    read_token_response,
    refresh_oauth_token,
    revoke_oauth_token,
    validate_meta_ads_token,
    validate_shopify_token_scopes,
    verify_shopify_oauth_callback,
)
from app.modules.oauth.router import (
    apply_oauth_account_selection,
    apply_sage_business_selection,
    clear_stale_oauth_authorization,
    get_oauth_config_requirement_error,
)
from app.modules.datasets.router import get_source_connection_config_status
from app.modules.datasets.services.sources import get_dataset_source
from app.modules.datasets.services.scheduling import (
    connection_sync_is_due,
    read_connection_schedule,
    write_connection_schedule,
)


class OAuthAndSchedulingTests(unittest.TestCase):
    def test_success_status_with_rejected_refresh_preserves_only_known_error_code(self):
        with (
            patch("app.modules.oauth.service.get_provider_credentials", return_value=("client", "secret")),
            patch("app.modules.oauth.service.get_provider_endpoint", return_value="https://example.test/token"),
            patch("app.modules.oauth.service.read_token_response",
                  return_value='{"error":"invalid_grant","error_description":"private-marker"}'),
            self.assertRaises(OAuthTokenExchangeError) as failure,
        ):
            refresh_oauth_token("google_ads", "example-refresh")
        self.assertEqual(str(failure.exception), "OAuth provider returned no refreshed access token: invalid_grant")

    def test_token_failure_identifies_known_errors_without_exposing_provider_body(self):
        url = "https://example.test/token"
        for code, expected in (("invalid_grant", ": invalid_grant"), ("private-marker", "")):
            error = HTTPError(url, 400, "Bad request", {}, BytesIO(json.dumps({
                "error": code, "error_description": "private-marker",
            }).encode()))
            with self.subTest(code=code), patch("app.modules.oauth.service.urlopen", side_effect=error), \
                    self.assertRaises(OAuthTokenExchangeError) as failure:
                read_token_response("google_ads", Request(url), "token exchange")
            self.assertEqual(str(failure.exception), f"OAuth token exchange failed with HTTP 400{expected}")

    def test_sage_business_selection_requires_a_choice_for_multiple_businesses(self):
        config = apply_sage_business_selection(
            {},
            [
                {"business_id": "business-1", "name": "Primary"},
                {"business_id": "business-2", "name": "Secondary"},
            ],
            {"access_token": "token"},
            {},
        )

        self.assertNotIn("business_id", config)
        self.assertEqual(
            config["_oauth_account_options"],
            [
                {"id": "business-1", "label": "Primary"},
                {"id": "business-2", "label": "Secondary"},
            ],
        )

    def test_sage_business_selection_auto_selects_single_business(self):
        config = apply_sage_business_selection(
            {
                "business_id": "stale-business",
                "_oauth_account_options": [
                    {"id": "stale-business", "label": "Stale"}
                ],
            },
            [{"business_id": "business-1", "name": "Primary"}],
            {"access_token": "token"},
            {},
        )

        self.assertEqual(config["business_id"], "business-1")
        self.assertNotIn("_oauth_account_options", config)

    def test_sage_business_selection_clears_previous_choice_for_multiple(self):
        config = apply_sage_business_selection(
            {"business_id": "business-1"},
            [
                {"business_id": "business-1", "name": "Primary"},
                {"business_id": "business-2", "name": "Secondary"},
            ],
            {"access_token": "token"},
            {},
        )

        self.assertNotIn("business_id", config)
        self.assertEqual(
            config["_oauth_account_options"],
            [
                {"id": "business-1", "label": "Primary"},
                {"id": "business-2", "label": "Secondary"},
            ],
        )

    def test_provider_account_selection_auto_selects_a_single_account(self):
        config = apply_oauth_account_selection(
            {
                "account_id": "stale-account",
                "business_id": "stale-business",
                "business_uuid": "stale-uuid",
                "_oauth_account_options": [
                    {"id": "stale-account", "label": "Stale"}
                ],
            },
            [
                {
                    "account_id": "account-1",
                    "business_id": "business-1",
                    "business_uuid": "uuid-1",
                    "name": "Primary",
                }
            ],
            "account_id",
            ("name",),
            missing_accounts_error="FreshBooks returned no accounts",
            additional_config_keys=(
                ("business_id", "business_id"),
                ("business_uuid", "business_uuid"),
            ),
        )

        self.assertEqual(config["account_id"], "account-1")
        self.assertEqual(config["business_id"], "business-1")
        self.assertEqual(config["business_uuid"], "uuid-1")
        self.assertNotIn("_oauth_account_options", config)

    def test_provider_account_selection_requires_a_choice_for_multiple_accounts(self):
        provider_cases = (
            (
                "account_id",
                "account_id",
                [
                    {"account_id": "account-1", "name": "Primary"},
                    {"account_id": "account-2", "name": "Secondary"},
                ],
            ),
            (
                "tenant_id",
                "tenantId",
                [
                    {"tenantId": "tenant-1", "tenantName": "Primary"},
                    {"tenantId": "tenant-2", "tenantName": "Secondary"},
                ],
            ),
            (
                "organization_id",
                "organization_id",
                [
                    {
                        "organization_id": "organization-1",
                        "name": "Primary",
                        "is_default_org": True,
                    },
                    {
                        "organization_id": "organization-2",
                        "name": "Secondary",
                    },
                ],
            ),
        )

        for config_key, record_key, records in provider_cases:
            with self.subTest(config_key=config_key):
                config = apply_oauth_account_selection(
                    {},
                    records,
                    record_key,
                    ("name", "tenantName"),
                    config_key=config_key,
                    missing_accounts_error="No accounts returned",
                )

                self.assertNotIn(config_key, config)
                self.assertEqual(
                    config["_oauth_account_options"],
                    [
                        {
                            "id": str(record[record_key]),
                            "label": next(
                                (
                                    str(record[key])
                                    for key in ("name", "tenantName")
                                    if record.get(key)
                                ),
                                str(record[record_key]),
                            ),
                        }
                        for record in records
                    ],
                )

    def test_provider_account_selection_preserves_a_valid_existing_choice(self):
        config = apply_oauth_account_selection(
            {"tenant_id": "tenant-2"},
            [
                {"tenantId": "tenant-1", "tenantName": "Primary"},
                {"tenantId": "tenant-2", "tenantName": "Secondary"},
            ],
            "tenantId",
            ("tenantName",),
            config_key="tenant_id",
            missing_accounts_error="Xero returned no organisations",
        )

        self.assertEqual(config["tenant_id"], "tenant-2")
        self.assertEqual(len(config["_oauth_account_options"]), 2)

    def test_provider_account_selection_clears_a_stale_choice(self):
        config = apply_oauth_account_selection(
            {"organization_id": "stale-organization"},
            [
                {"organization_id": "organization-1", "name": "Primary"},
                {"organization_id": "organization-2", "name": "Secondary"},
            ],
            "organization_id",
            ("name",),
            missing_accounts_error="Zoho Books returned no organizations",
        )

        self.assertNotIn("organization_id", config)
        self.assertEqual(len(config["_oauth_account_options"]), 2)

    def test_reconnect_removes_failed_stored_credential_for_every_oauth_connector(self):
        credential = types.SimpleNamespace(
            refresh_token_encrypted="encrypted-refresh-token",
            access_token_encrypted="encrypted-access-token",
        )

        class FakeQuery:
            def filter(self, *_args, **_kwargs):
                return self

            def first(self):
                return credential

        class FakeDb:
            def __init__(self):
                self.deleted = None
                self.commit_count = 0

            def query(self, _model):
                return FakeQuery()

            def delete(self, value):
                self.deleted = value

            def commit(self):
                self.commit_count += 1

        for source_type in (
            "google_analytics",
            "google_ads",
            "hubspot",
            "meta_ads",
            "quickbooks",
            "freshbooks",
            "sage",
            "xero",
            "zoho_books",
            "salesforce",
            "shopify",
            "woocommerce",
        ):
            with self.subTest(source_type=source_type):
                db = FakeDb()
                connection = types.SimpleNamespace(
                    id=42,
                    source_type=source_type,
                    connection_config=None,
                    authorization_error="authorization is no longer valid",
                )

                with patch(
                    "app.modules.oauth.router.decrypt_token",
                    return_value="refresh-token",
                ), patch(
                    "app.modules.oauth.router.revoke_oauth_token",
                ) as revoke_token:
                    clear_stale_oauth_authorization(db, connection)

                self.assertIs(db.deleted, credential)
                self.assertEqual(db.commit_count, 1)
                if source_type == "quickbooks":
                    revoke_token.assert_called_once_with(
                        "quickbooks",
                        "refresh-token",
                    )
                else:
                    revoke_token.assert_not_called()

    def test_pkce_challenge_matches_rfc7636_s256(self):
        self.assertEqual(
            create_pkce_challenge(
                "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
            ),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
        )

    def test_salesforce_authorization_url_includes_pkce(self):
        with patch.dict(
            os.environ,
            {
                "SALESFORCE_CLIENT_ID": "client-id",
                "SALESFORCE_CLIENT_SECRET": "client-secret",
                "SALESFORCE_OAUTH_AUTHORIZATION_URL": (
                    "https://login.salesforce.com/services/oauth2/authorize"
                ),
                "SALESFORCE_OAUTH_TOKEN_URL": (
                    "https://login.salesforce.com/services/oauth2/token"
                ),
                "SALESFORCE_OAUTH_SCOPES": "api refresh_token",
                "OAUTH_CALLBACK_URL": (
                    "https://api.example.com/oauth/callback"
                ),
            },
            clear=False,
        ):
            url = build_authorization_url(
                "salesforce",
                "state-1",
                code_challenge="challenge-1",
            )

        query = parse_qs(urlparse(url).query)
        self.assertEqual(query["code_challenge"], ["challenge-1"])
        self.assertEqual(query["code_challenge_method"], ["S256"])

    def test_square_authorization_url_selects_the_production_account(self):
        with patch.dict(
            os.environ,
            {
                "SQUARE_CLIENT_ID": "client-id",
                "SQUARE_CLIENT_SECRET": "client-secret",
                "SQUARE_OAUTH_AUTHORIZATION_URL": (
                    "https://connect.squareup.com/oauth2/authorize"
                ),
                "SQUARE_OAUTH_TOKEN_URL": (
                    "https://connect.squareup.com/oauth2/token"
                ),
                "SQUARE_OAUTH_SCOPES": "ORDERS_READ",
                "OAUTH_CALLBACK_URL": (
                    "https://api.example.com/oauth/callback"
                ),
            },
            clear=False,
        ):
            url = build_authorization_url("square", "state-1")

        query = parse_qs(urlparse(url).query)
        self.assertEqual(query["scope"], ["ORDERS_READ"])
        self.assertEqual(query["session"], ["false"])

    def test_meta_ads_authorization_rerequests_ads_read(self):
        with patch.dict(
            os.environ,
            {
                "META_ADS_APP_ID": "app-id",
                "META_ADS_APP_SECRET": "app-secret",
                "META_ADS_OAUTH_AUTHORIZATION_URL": (
                    "https://www.facebook.com/v26.0/dialog/oauth"
                ),
                "META_ADS_OAUTH_TOKEN_URL": (
                    "https://graph.facebook.com/v26.0/oauth/access_token"
                ),
                "META_ADS_OAUTH_SCOPES": "ads_read",
                "OAUTH_CALLBACK_URL": (
                    "https://api.example.com/oauth/callback"
                ),
            },
            clear=False,
        ):
            url = build_authorization_url("meta_ads", "state-1")

        query = parse_qs(urlparse(url).query)
        self.assertEqual(query["scope"], ["ads_read"])
        self.assertEqual(query["auth_type"], ["rerequest"])

    def test_meta_ads_business_login_uses_configuration_id(self):
        with patch.dict(
            os.environ,
            {
                "META_ADS_APP_ID": "app-id",
                "META_ADS_APP_SECRET": "app-secret",
                "META_ADS_OAUTH_AUTHORIZATION_URL": (
                    "https://www.facebook.com/v26.0/dialog/oauth"
                ),
                "META_ADS_OAUTH_TOKEN_URL": (
                    "https://graph.facebook.com/v26.0/oauth/access_token"
                ),
                "META_ADS_OAUTH_CONFIG_ID": "configuration-id",
                "META_ADS_OAUTH_SCOPES": "ads_read",
                "OAUTH_CALLBACK_URL": (
                    "https://api.example.com/oauth/callback"
                ),
            },
            clear=False,
        ):
            url = build_authorization_url("meta_ads", "state-1")

        query = parse_qs(urlparse(url).query)
        self.assertEqual(query["config_id"], ["configuration-id"])
        self.assertNotIn("scope", query)
        self.assertNotIn("auth_type", query)

    def test_meta_ads_token_requires_granted_ads_read(self):
        class FakeResponse:
            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

            def read(self):
                return json.dumps(
                    {
                        "data": [
                            {"permission": "public_profile", "status": "granted"},
                            {"permission": "ads_read", "status": "declined"},
                        ]
                    }
                ).encode("utf-8")

        with patch.dict(
            os.environ,
            {
                "META_ADS_API_BASE_URL": "https://graph.facebook.com",
                "META_ADS_GRAPH_VERSION": "v26.0",
            },
            clear=False,
        ), patch(
            "app.modules.oauth.service.urlopen",
            return_value=FakeResponse(),
        ) as mocked_urlopen:
            with self.assertRaisesRegex(
                OAuthTokenExchangeError,
                "did not grant ads_read",
            ):
                validate_meta_ads_token({"access_token": "token"})

        request = mocked_urlopen.call_args.args[0]
        self.assertEqual(
            request.full_url,
            "https://graph.facebook.com/v26.0/me/permissions",
        )
        self.assertTrue(request.headers["Authorization"].endswith(" token"))

    def test_meta_ads_discovers_authorized_accounts(self):
        class FakeResponse:
            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

            def read(self):
                return json.dumps(
                    {
                        "data": [
                            {
                                "id": "act_123",
                                "name": "Primary account",
                            },
                            {
                                "account_id": "456",
                                "name": "Secondary account",
                            },
                        ]
                    }
                ).encode("utf-8")

        with patch.dict(
            os.environ,
            {
                "META_ADS_API_BASE_URL": "https://graph.facebook.com",
                "META_ADS_GRAPH_VERSION": "v26.0",
            },
            clear=False,
        ), patch(
            "app.modules.oauth.service.urlopen",
            return_value=FakeResponse(),
        ) as mocked_urlopen:
            accounts = get_meta_ads_ad_accounts("token")

        self.assertEqual(
            accounts,
            [
                {
                    "ad_account_id": "act_123",
                    "name": "Primary account",
                    "account_status": None,
                },
                {
                    "ad_account_id": "act_456",
                    "name": "Secondary account",
                    "account_status": None,
                },
            ],
        )
        request = mocked_urlopen.call_args.args[0]
        self.assertIn(
            "/v26.0/me/adaccounts?",
            request.full_url,
        )
        self.assertTrue(request.headers["Authorization"].endswith(" token"))

    def test_lightspeed_r_series_authorization_url_uses_read_only_pkce(self):
        with patch.dict(
            os.environ,
            {
                "LIGHTSPEED_CLIENT_ID": "client-id",
                "LIGHTSPEED_CLIENT_SECRET": "client-secret",
                "LIGHTSPEED_OAUTH_AUTHORIZATION_URL": (
                    "https://cloud.lightspeedapp.com/auth/oauth/authorize"
                ),
                "LIGHTSPEED_OAUTH_TOKEN_URL": (
                    "https://cloud.lightspeedapp.com/auth/oauth/token"
                ),
                "LIGHTSPEED_OAUTH_SCOPES": "employee:register_read",
                "OAUTH_TOKEN_ENCRYPTION_KEY": Fernet.generate_key().decode(),
                "OAUTH_CALLBACK_URL": (
                    "https://api.example.com/oauth/callback"
                ),
            },
            clear=False,
        ):
            url = build_authorization_url(
                "lightspeed",
                "state-1",
                {"account_id": "123456"},
                code_challenge="challenge-1",
            )

        parsed = urlparse(url)
        query = parse_qs(parsed.query)
        self.assertEqual(
            parsed.path,
            "/auth/oauth/authorize",
        )
        self.assertEqual(query["scope"], ["employee:register_read"])
        self.assertNotIn("redirect_uri", query)
        self.assertEqual(query["code_challenge"], ["challenge-1"])
        self.assertEqual(query["code_challenge_method"], ["S256"])

    def test_lightspeed_token_exchange_omits_unregistered_redirect_uri(self):
        with patch.dict(
            os.environ,
            {
                "LIGHTSPEED_CLIENT_ID": "client-id",
                "LIGHTSPEED_CLIENT_SECRET": "client-secret",
                "LIGHTSPEED_OAUTH_AUTHORIZATION_URL": (
                    "https://cloud.lightspeedapp.com/auth/oauth/authorize"
                ),
                "LIGHTSPEED_OAUTH_TOKEN_URL": (
                    "https://cloud.lightspeedapp.com/auth/oauth/token"
                ),
                "LIGHTSPEED_OAUTH_SCOPES": "employee:register_read",
                "OAUTH_CALLBACK_URL": (
                    "https://api.example.com/oauth/callback"
                ),
            },
            clear=False,
        ), patch(
            "curl_cffi.requests.post",
            return_value=types.SimpleNamespace(
                status_code=200,
                text='{"access_token":"access-token"}',
            ),
        ) as mocked_post:
            exchange_code(
                "lightspeed",
                "auth-code",
                {"account_id": "123456"},
                code_verifier="verifier-1",
            )

        body = parse_qs(
            mocked_post.call_args.kwargs["data"].decode("utf-8")
        )
        self.assertNotIn("redirect_uri", body)
        self.assertEqual(body["code_verifier"], ["verifier-1"])

    def test_lightspeed_token_requests_use_browser_compatible_transport(self):
        request = build_token_request(
            "lightspeed",
            "https://cloud.lightspeedapp.com/auth/oauth/token",
            {"grant_type": "refresh_token", "refresh_token": "refresh-1"},
            {"Accept": "application/json"},
        )
        accepted = types.SimpleNamespace(
            status_code=200,
            text='{"access_token":"access-token"}',
        )

        with patch(
            "curl_cffi.requests.post",
            return_value=accepted,
        ) as post, patch(
            "app.modules.oauth.service.urlopen",
        ) as urlopen:
            body = read_token_response(
                "lightspeed",
                request,
                "token refresh",
            )

        self.assertEqual(body, '{"access_token":"access-token"}')
        post.assert_called_once_with(
            "https://cloud.lightspeedapp.com/auth/oauth/token",
            data=request.data,
            headers={
                "Accept": "application/json",
                "Content-type": "application/x-www-form-urlencoded",
            },
            timeout=20,
            impersonate="chrome",
        )
        urlopen.assert_not_called()

    def test_lightspeed_x_token_exchange_uses_callback_domain_prefix(self):
        class FakeResponse:
            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

            def read(self):
                return b'{"access_token":"access-token"}'

        with patch.dict(
            os.environ,
            {
                "LIGHTSPEED_X_CLIENT_ID": "client-id",
                "LIGHTSPEED_X_CLIENT_SECRET": "client-secret",
                "LIGHTSPEED_X_OAUTH_AUTHORIZATION_URL": (
                    "https://secure.retail.lightspeed.app/connect"
                ),
                "LIGHTSPEED_X_OAUTH_TOKEN_URL_TEMPLATE": (
                    "https://{domain_prefix}.retail.lightspeed.app/api/1.0/token"
                ),
                "LIGHTSPEED_X_OAUTH_SCOPES": (
                    "sales:read customers:read products:read"
                ),
                "OAUTH_CALLBACK_URL": (
                    "https://api.example.com/oauth/callback"
                ),
            },
            clear=False,
        ), patch(
            "app.modules.oauth.service.urlopen",
            return_value=FakeResponse(),
        ) as mocked_urlopen:
            exchange_code(
                "lightspeed_x",
                "auth-code",
                {"domain_prefix": "client-store"},
            )

        request = mocked_urlopen.call_args.args[0]
        self.assertEqual(
            request.full_url,
            "https://client-store.retail.lightspeed.app/api/1.0/token",
        )
        body = parse_qs(request.data.decode("utf-8"))
        self.assertNotIn("code_verifier", body)

    def test_lightspeed_o_authorization_allows_provider_without_scopes(self):
        with patch.dict(
            os.environ,
            {
                "LIGHTSPEED_O_CLIENT_ID": "client-id",
                "LIGHTSPEED_O_CLIENT_SECRET": "client-secret",
                "LIGHTSPEED_O_OAUTH_AUTHORIZATION_URL": (
                    "https://my.kounta.com/authorize"
                ),
                "LIGHTSPEED_O_OAUTH_TOKEN_URL": (
                    "https://api.kounta.com/v1/token"
                ),
                "LIGHTSPEED_O_OAUTH_SCOPES": "",
                "OAUTH_TOKEN_ENCRYPTION_KEY": Fernet.generate_key().decode(),
                "OAUTH_CALLBACK_URL": "https://api.example.com/oauth/callback",
            },
            clear=False,
        ):
            url = build_authorization_url("lightspeed_o", "state-1")

        query = parse_qs(urlparse(url).query)
        self.assertEqual(query["response_type"], ["code"])
        self.assertNotIn("scope", query)

    def test_woocommerce_authorization_url_uses_store_owner_callback(self):
        with patch.dict(
            os.environ,
            {
                "OAUTH_CALLBACK_URL": (
                    "https://api.example.com/oauth/callback"
                ),
                "DECISIONATE_WEB_APP_URL": "https://app.example.com",
            },
            clear=False,
        ):
            url = build_woocommerce_authorization_url(
                "https://shop.example.com",
                "state-1",
            )

        parsed = urlparse(url)
        query = parse_qs(parsed.query)
        self.assertEqual(parsed.path, "/wc-auth/v1/authorize")
        self.assertEqual(query["app_name"], ["Decisionate"])
        self.assertEqual(query["scope"], ["read"])
        self.assertEqual(query["user_id"], ["state-1"])
        self.assertEqual(
            query["callback_url"],
            ["https://api.example.com/oauth/callback"],
        )
        self.assertEqual(
            query["return_url"],
            ["https://app.example.com/connections"],
        )

    def test_salesforce_token_exchange_includes_pkce_verifier(self):
        class FakeResponse:
            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

            def read(self):
                return b'{"access_token":"access-token"}'

        with patch.dict(
            os.environ,
            {
                "SALESFORCE_CLIENT_ID": "client-id",
                "SALESFORCE_CLIENT_SECRET": "client-secret",
                "SALESFORCE_OAUTH_TOKEN_URL": (
                    "https://login.salesforce.com/services/oauth2/token"
                ),
                "OAUTH_CALLBACK_URL": (
                    "https://api.example.com/oauth/callback"
                ),
            },
            clear=False,
        ), patch(
            "app.modules.oauth.service.urlopen",
            return_value=FakeResponse(),
        ) as mocked_urlopen:
            payload = exchange_code(
                "salesforce",
                "auth-code",
                code_verifier="verifier-1",
            )

        request = mocked_urlopen.call_args.args[0]
        body = parse_qs(request.data.decode("utf-8"))
        self.assertEqual(payload["access_token"], "access-token")
        self.assertEqual(body["code_verifier"], ["verifier-1"])

    def test_provider_url_and_encrypted_token(self):
        key = Fernet.generate_key().decode()
        with patch.dict(
            os.environ,
            {
                "SHOPIFY_CLIENT_ID": "client-id",
                "SHOPIFY_CLIENT_SECRET": "client-secret",
                "SHOPIFY_OAUTH_AUTHORIZATION_URL_TEMPLATE": (
                    "https://{shop_domain}/admin/oauth/authorize"
                ),
                "SHOPIFY_OAUTH_TOKEN_URL_TEMPLATE": (
                    "https://{shop_domain}/admin/oauth/access_token"
                ),
                "SHOPIFY_OAUTH_SCOPES": (
                    "read_orders read_all_orders read_products read_customers"
                ),
                "SHOPIFY_REQUIRE_ALL_ORDERS_ACCESS": "false",
                "OAUTH_TOKEN_ENCRYPTION_KEY": key,
            },
            clear=False,
        ):
            url = build_authorization_url(
                "shopify",
                "state-1",
                {"shop_domain": "shop.myshopify.com"},
            )
            encrypted = encrypt_token("access-token")

            self.assertTrue(is_oauth_provider_configured("shopify"))
            self.assertIn("state=state-1", url)
            self.assertEqual(
                parse_qs(urlparse(url).query)["scope"],
                ["read_orders"],
            )
            self.assertNotEqual(encrypted, "access-token")
            self.assertEqual(decrypt_token(encrypted), "access-token")

    def test_shopify_token_must_grant_all_order_scope(self):
        with patch.dict(
            os.environ,
            {"SHOPIFY_REQUIRE_ALL_ORDERS_ACCESS": "true"},
            clear=False,
        ):
            validate_shopify_token_scopes(
                {"scope": "read_orders,read_all_orders"}
            )
            with self.assertRaisesRegex(
                OAuthTokenExchangeError,
                "did not grant the required scope.*read_all_orders",
            ):
                validate_shopify_token_scopes({"scope": "read_orders"})

    def test_shopify_all_orders_scope_can_be_disabled_without_recreating_app(self):
        key = Fernet.generate_key().decode()
        with patch.dict(
            os.environ,
            {
                "SHOPIFY_CLIENT_ID": "client-id",
                "SHOPIFY_CLIENT_SECRET": "client-secret",
                "SHOPIFY_OAUTH_AUTHORIZATION_URL_TEMPLATE": (
                    "https://{shop_domain}/admin/oauth/authorize"
                ),
                "SHOPIFY_OAUTH_TOKEN_URL_TEMPLATE": (
                    "https://{shop_domain}/admin/oauth/access_token"
                ),
                "SHOPIFY_OAUTH_SCOPES": "read_orders read_all_orders",
                "SHOPIFY_REQUIRE_ALL_ORDERS_ACCESS": "false",
                "OAUTH_TOKEN_ENCRYPTION_KEY": key,
            },
            clear=False,
        ):
            url = build_authorization_url(
                "shopify",
                "state-1",
                {"shop_domain": "shop.myshopify.com"},
            )

        self.assertEqual(
            parse_qs(urlparse(url).query)["scope"],
            ["read_orders"],
        )

    def test_shopify_oauth_callback_requires_matching_shop_and_hmac(self):
        callback = {
            "code": "authorization-code",
            "shop": "store.myshopify.com",
            "state": "state-1",
            "timestamp": "1726000000",
        }
        message = "&".join(
            f"{key}={value}"
            for key, value in sorted(callback.items())
        )
        callback["hmac"] = hmac.new(
            b"client-secret",
            message.encode("utf-8"),
            hashlib.sha256,
        ).hexdigest()

        with patch.dict(
            os.environ,
            {
                "SHOPIFY_CLIENT_ID": "client-id",
                "SHOPIFY_CLIENT_SECRET": "client-secret",
            },
            clear=False,
        ):
            verify_shopify_oauth_callback(
                callback,
                "https://store.myshopify.com/",
            )
            callback["shop"] = "other.myshopify.com"
            with self.assertRaisesRegex(
                OAuthTokenExchangeError,
                "does not match the configured shop",
            ):
                verify_shopify_oauth_callback(
                    callback,
                    "https://store.myshopify.com/",
                )

    def test_google_analytics_uses_default_offline_callback(self):
        key = Fernet.generate_key().decode()
        with patch.dict(
            os.environ,
            {
                "GOOGLE_ANALYTICS_CLIENT_ID": "client-id",
                "GOOGLE_ANALYTICS_CLIENT_SECRET": "client-secret",
                "GOOGLE_ANALYTICS_OAUTH_AUTHORIZATION_URL": (
                    "https://accounts.google.com/o/oauth2/v2/auth"
                ),
                "GOOGLE_ANALYTICS_OAUTH_TOKEN_URL": (
                    "https://oauth2.googleapis.com/token"
                ),
                "GOOGLE_ANALYTICS_OAUTH_SCOPES": (
                    "https://www.googleapis.com/auth/analytics.readonly"
                ),
                "OAUTH_CALLBACK_URL": (
                    "http://localhost:8000/oauth/callback"
                ),
                "OAUTH_TOKEN_ENCRYPTION_KEY": key,
            },
            clear=False,
        ):
            url = build_authorization_url(
                "google_analytics",
                "state-1",
            )

        query = parse_qs(urlparse(url).query)
        self.assertEqual(
            query["redirect_uri"],
            [
                "http://localhost:8000/oauth/callback"
            ],
        )
        self.assertEqual(query["access_type"], ["offline"])
        self.assertEqual(query["prompt"], ["consent"])
        self.assertEqual(
            query["scope"],
            ["https://www.googleapis.com/auth/analytics.readonly"],
        )

    def test_google_ads_authorization_uses_offline_adwords_scope(self):
        key = Fernet.generate_key().decode()
        with patch.dict(
            os.environ,
            {
                "GOOGLE_ADS_CLIENT_ID": "client-id",
                "GOOGLE_ADS_CLIENT_SECRET": "client-secret",
                "GOOGLE_ADS_OAUTH_AUTHORIZATION_URL": (
                    "https://accounts.google.com/o/oauth2/v2/auth"
                ),
                "GOOGLE_ADS_OAUTH_TOKEN_URL": (
                    "https://oauth2.googleapis.com/token"
                ),
                "GOOGLE_ADS_OAUTH_SCOPES": (
                    "https://www.googleapis.com/auth/adwords"
                ),
                "OAUTH_CALLBACK_URL": (
                    "https://api.example.com/oauth/callback"
                ),
                "OAUTH_TOKEN_ENCRYPTION_KEY": key,
            },
            clear=False,
        ):
            url = build_authorization_url(
                "google_ads",
                "state-1",
            )

        query = parse_qs(urlparse(url).query)
        self.assertEqual(
            query["scope"],
            ["https://www.googleapis.com/auth/adwords"],
        )
        self.assertEqual(query["access_type"], ["offline"])
        self.assertEqual(query["prompt"], ["consent"])

    def test_google_business_profile_uses_offline_business_scope(self):
        key = Fernet.generate_key().decode()
        with patch.dict(
            os.environ,
            {
                "GOOGLE_BUSINESS_PROFILE_CLIENT_ID": "client-id",
                "GOOGLE_BUSINESS_PROFILE_CLIENT_SECRET": "client-secret",
                "GOOGLE_BUSINESS_PROFILE_OAUTH_AUTHORIZATION_URL": (
                    "https://accounts.google.com/o/oauth2/v2/auth"
                ),
                "GOOGLE_BUSINESS_PROFILE_OAUTH_TOKEN_URL": (
                    "https://oauth2.googleapis.com/token"
                ),
                "GOOGLE_BUSINESS_PROFILE_OAUTH_SCOPES": (
                    "https://www.googleapis.com/auth/business.manage"
                ),
                "OAUTH_CALLBACK_URL": (
                    "https://api.example.com/oauth/callback"
                ),
                "OAUTH_TOKEN_ENCRYPTION_KEY": key,
            },
            clear=False,
        ):
            url = build_authorization_url(
                "google_business_profile",
                "state-1",
            )

        query = parse_qs(urlparse(url).query)
        self.assertEqual(
            query["scope"],
            ["https://www.googleapis.com/auth/business.manage"],
        )
        self.assertEqual(query["access_type"], ["offline"])
        self.assertEqual(query["prompt"], ["consent"])

    def test_quickbooks_token_revocation_uses_the_intuit_endpoint(self):
        class FakeResponse:
            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

        with patch.dict(
            os.environ,
            {
                "QUICKBOOKS_CLIENT_ID": "client-id",
                "QUICKBOOKS_CLIENT_SECRET": "client-secret",
                "QUICKBOOKS_OAUTH_TOKEN_URL": (
                    "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer"
                ),
                "QUICKBOOKS_OAUTH_REVOCATION_URL": (
                    "https://developer.api.intuit.com/v2/oauth2/tokens/revoke"
                ),
            },
            clear=False,
        ), patch(
            "app.modules.oauth.service.urlopen",
            return_value=FakeResponse(),
        ) as mocked_urlopen:
            revoke_oauth_token(
                "quickbooks",
                "refresh-token",
            )

        request = mocked_urlopen.call_args.args[0]
        self.assertEqual(
            request.full_url,
            "https://developer.api.intuit.com/v2/oauth2/tokens/revoke",
        )
        self.assertEqual(
            json.loads(request.data.decode("utf-8")),
            {"token": "refresh-token"},
        )
        self.assertTrue(request.headers["Authorization"].startswith("Basic "))

    def test_oauth_requires_connector_specific_configuration(self):
        self.assertEqual(
            get_oauth_config_requirement_error(
                "google_analytics",
                {},
            ),
            "Enter and save the GA4 property ID before connecting with OAuth",
        )
        self.assertEqual(
            get_oauth_config_requirement_error(
                "shopify",
                {"shop_domain": "store.myshopify.com"},
            ),
            None,
        )
        self.assertEqual(
            get_oauth_config_requirement_error(
                "meta_ads",
                {},
            ),
            None,
        )
        meta_source = get_dataset_source("meta_ads")
        self.assertEqual(meta_source["oauth_account_key"], "ad_account_id")
        self.assertNotIn("ad_account_id", meta_source["required_config_keys"])
        self.assertEqual(
            get_oauth_config_requirement_error(
                "google_ads",
                {},
            ),
            "Enter and save the Google Ads customer ID before connecting with OAuth",
        )
        self.assertEqual(
            get_oauth_config_requirement_error(
                "lightspeed_x",
                {"resource_types": "sales"},
            ),
            "Enter and save the Lightspeed X-Series domain prefix before connecting with OAuth",
        )
        self.assertIsNone(
            get_oauth_config_requirement_error(
                "lightspeed_x",
                {"domain_prefix": "demo-store"},
            )
        )
        self.assertIsNone(
            get_oauth_config_requirement_error(
                "hubspot",
                {},
            )
        )

    def test_sage_checks_saved_region_before_starting_oauth(self):
        for country in ("CA", "GB", "IE"):
            with self.subTest(country=country):
                self.assertIsNone(get_oauth_config_requirement_error("sage", {"country": country}))
        self.assertIn("retired the US edition", get_oauth_config_requirement_error("sage", {"country": "USA"}))
        self.assertIn("not available", get_oauth_config_requirement_error("sage", {"country": "FR"}))
        self.assertIn("save the Sage region", get_oauth_config_requirement_error("sage", {}))

    def test_woocommerce_store_url_must_be_https_before_oauth(self):
        source = get_dataset_source("woocommerce")
        self.assertEqual(
            get_source_connection_config_status(
                source,
                {"store_url": "http://shop.example.com"},
            ),
            (["store_url"], [], ["store_url"]),
        )
        self.assertEqual(
            get_source_connection_config_status(
                source,
                {"store_url": "https://shop.example.com"},
            ),
            (["store_url"], ["store_url"], []),
        )

    def test_schedule_is_explicit_and_due(self):
        config = write_connection_schedule(
            '{"property_id":"123"}',
            True,
            24,
        )
        self.assertEqual(read_connection_schedule(config), (True, 24))
        self.assertTrue(
            connection_sync_is_due(
                datetime.now() - timedelta(hours=25),
                datetime.now(),
                24,
            )
        )

        with self.assertRaises(ValueError):
            write_connection_schedule(
                '{"property_id":"123"}',
                True,
                6,
            )

    def test_weekly_schedule_uses_selected_day(self):
        scheduled_time = datetime(2026, 8, 26, 10, 0)
        self.assertTrue(
            connection_sync_is_due(
                scheduled_time - timedelta(days=7, hours=1),
                scheduled_time,
                168,
                "09:00",
                "UTC",
                "2026-08-26",
                3,
            )
        )

if __name__ == "__main__":
    unittest.main()
