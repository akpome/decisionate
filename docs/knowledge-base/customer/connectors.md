# Connector availability and setup

Use Connections to see the current deployment's connector catalog. A provider
appearing in the source registry does not prove that its integration is enabled,
authorized or usable for your account.

## What the catalog covers

Registry families include analytics and advertising, CRM, accounting, commerce,
payments, database queries and file uploads. Examples include Google Analytics,
Google Ads, Search Console, Meta Ads, Salesforce, HubSpot, Shopify, WooCommerce,
Square, Stripe, QuickBooks, FreshBooks, Sage, Xero, Zoho Books and Lightspeed
series, plus PostgreSQL, MySQL and SQL Server sources.

Lightspeed series are separate integrations, not interchangeable credentials or
schemas. The registry explicitly keeps Lightspeed K and O planned. Consult the
generated connector catalog for the exact registry inventory and Connections for
runtime availability. Do not infer availability from a marketing list or a
provider's own API documentation.

## Registry inventory

The reviewed registry contains these 27 source entries. This list includes file
and database sources; it is not a count of 27 enabled OAuth integrations.

| Family | Source entries |
| --- | --- |
| Files | CSV, Excel, JSON, Parquet |
| Databases | PostgreSQL, MySQL, SQL Server |
| Analytics | Google Analytics, Google Search Console |
| Advertising | Google Ads, Meta Ads |
| Other business sources | Google Business Profile, HubSpot, Salesforce Sales Cloud |
| Accounting | QuickBooks, FreshBooks, Sage Cloud Accounting, Xero, Zoho Books |
| Payments | Stripe, Square |
| Commerce | Shopify, WooCommerce, Lightspeed Retail R-Series, Lightspeed Retail X-Series |
| Restaurant | Lightspeed Restaurant K-Series, Lightspeed Restaurant O-Series |

Required configuration and actual availability remain source/deployment-specific.
K-Series and O-Series remain explicitly planned. A listed source does not prove
that its provider grants access to a particular customer's account.

## Connect safely

1. In Connections, open Connection sources and choose Add on the provider you need.
   This saves a connection and opens Configure added connections. Adding alone
   does not authorize the provider or create an imported dataset.
2. Provide the account, property, shop, company, tenant or object identifier
   requested for that connector. Use the provider account with appropriate access.
3. Complete authorization or enter credentials only in the designated controls.
4. Choose Sync now when available. Wait for the sync and open the resulting
   dataset to check the dates and a few values.
5. If the connection offers Enable automatic sync, choose its frequency
   and local time, check the detected Sync time zone, then choose Save schedule. A sync schedule updates
   source data; it is not the schedule that emails a weekly report.

Permissions, provider limits, regional support and available history can constrain
the result. A token refresh does not create new permissions or missing history.

Never paste secrets into support chat. A chatbot should not guess provider API
versions, scopes or column names. A vendor-specific question not covered by the
reviewed source needs current official vendor documentation or human review.

## How does Connections choose the automatic sync time zone?

Weekly Reports and Connections share the workspace time zone. The workspace
owner can choose it in **Settings > Regional settings** and click **Save regional settings**.
Before a workspace zone is saved, a new connection uses your browser's time zone
or UTC if unavailable. Existing saved schedules keep their zone until you change it.

1. Open **Connections > Configure added connections** and expand **Automatic sync**.
2. Check **Enable automatic sync**. Choose Daily or Weekly under **Frequency**.
   For Weekly, also choose the day.
3. Check **Sync time zone**. To change it, follow **Settings**. Enter the
   time in that zone under **At local time**.
4. Click **Save schedule**. For an older connection without a saved time zone,
   this applies the detected zone. Opening a saved schedule on another device
   or reconnecting from another city does not change its time zone.

For example, an 8 a.m. Halifax sync stays at 8 a.m. local time when the clocks
change. To compare winter and summer, add **halifax-sync-times.csv** from
**Datasets > Sample datasets > Connections and source formats**. January shows
12:00 UTC and July shows 11:00 UTC. This sample does not connect to a provider.
Changing the workspace time zone preserves local sync times and affects when
weekly reports run. It does not change imported dates or past reports.

## How does Decisionate detect currency?

Return on spend, Profitability, Cash flow planning and Spending Tests (including
Forecasts) check the selected amounts for a recorded currency. For example,
selecting an expense recorded in EUR sets the spending currency to EUR even
when the business is in Canada. Use amounts in one currency. Decisionate
does not convert money or add together conflicting currencies.

If the records have no currency, the new setup suggests one using the business
country, then the time zone or browser region. Check the suggestion before
confirming. The owner can change **Settings > Regional settings > Default currency**
or choose **Automatic**. A default is not proof of the source currency.
Existing saved reports and subscription prices do not change.

## Who gets an email when a connection loses OAuth access?

When a sync or access check finds that a connected provider needs fresh
permission, the workspace owner receives an email naming the workspace and
connection. For a managed agency client, the client owner receives the
agency-branded notice, not the agency or other client users. Other workspaces
receive a Decisionate notice. Repeated checks do not send reminders while
the same connection is waiting for you to reconnect.

Open **Connections** in the affected workspace. Choose **Reconnect with OAuth**
on the named connection, sign in with the provider account that has access,
and approve the permissions. Check the next sync to confirm that new data
is arriving. A temporary provider outage does not require reauthorization.

## Request an older date range

1. Open Connections > Configure added connections. Find the authorized
   source and choose Advanced date range when available.
2. Set From and To, then choose Sync selected range. Use dates within
   the allowed range. A provider can still restrict how much history it
   returns, so selecting a range does not guarantee complete data.
3. Let the pull finish before starting another one. Longer imports can
   run in chunks. Open the resulting dataset and verify the actual dates
   and rows before running a report or forecast.

## Why can't I connect a US Sage Accounting business?

Sage retired the US edition of Sage Business Cloud Accounting. Retrying or
choosing Canada for a US business will not restore access. If you already
exported your US records, open Datasets, choose Add data, then Upload file
and select your CSV. A file import does not set up automatic sync.

For a Sage Accounting business registered in Canada, Ireland or the United
Kingdom, open Connections > Configure added connections, find Sage Cloud
Accounting, select the business's own region, then connect with OAuth.
This connector is for Sage Accounting, not every product sold by Sage.

## How do I connect Google Business Profile?

In Connections > Connection sources, choose Add on Google Business Profile
when it is available. In Configure added connections, authorize a Google
account that manages the business locations you want to use. Select a location
offered for that account and sync. The dataset contains daily profile
performance such as website clicks and direction requests, not Google Ads or
Search Console data. Google must grant the app API access. If authorization or
locations are unavailable, check the connected Google account and provider
access rather than adding another connection.

## Which Lightspeed Retail connector should I choose?

In Connections > Connection sources, choose the series you actually use.
For R-Series, add Lightspeed Retail (R-Series), authorize it and supply the
retail account ID. For X-Series, add Lightspeed Retail (X-Series), enter your
store prefix, authorize it and choose the records to import. Finish in
Configure added connections and check the first synced dataset. Credentials,
identifiers and fields are not interchangeable across series. Restaurant
K-Series and O-Series are not enabled by either Retail connector.

## Where did my connector go after I added it?

Open Connections and choose Configure added connections. After a provider is
added successfully, its card disappears from Connection sources so you do not
add it twice. This is expected even if it still needs authorization.

1. Find the saved connection by name. Finish its account selection or
   authorization, then sync. If no rows arrive, check the account and date range
   before adding anything else.
2. Use the same saved connection to change its settings, sync again or remove
   it. Pausing automatic sync does not remove the connection from this tab.
3. After the last saved connection for that provider is removed, its card is
   available in Connection sources again. With no saved connections at all,
   the configuration tab is hidden. If adding failed, retry from the catalog
   after resolving the error. Switch workspaces only if you intended to manage
   a different workspace's connections.
