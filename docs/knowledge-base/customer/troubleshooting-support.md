# Safe troubleshooting and support requests

Start with the active workspace, actual source coverage and the last confirmed
operation. A generic unavailable message is not proof of data loss, an expired
subscription, an AI failure or a connector permissions problem.

## Ask Decisionate

Open Help & Support and find Ask Decisionate. Type under Your question and
select Send question, or choose one of the suggested starting questions. You
can expand the cited documentation or open the relevant product page. If no
direct answer matches, the bot automatically uses AI to find reviewed guides when
the provider is available. The answer still comes from the reviewed guides.

If it cannot confirm an answer, it says so. Related questions and answers are
shown separately when helpful. Expand a question to read the reviewed answer and
use Open page to go to the applicable tool. These are not answers to an original
question the guides could not confirm.
Ask one question at a time or name the feature you want to use. Missing
documentation does not prove a feature is supported, unavailable or planned.
Human support can investigate missing details or live account issues.

Questions with direct answers are not sent to an AI provider. When AI reasoning
is needed, the current question and up to two recent user questions may be sent
alongside relevant guides. Do not include credentials or
private records. Ask Decisionate cannot inspect your account or datasets, access
GitHub, execute actions, or use business-analysis AI credits. Decisionate does
not save a server-side chat history. Clear the conversation, leave the page or
switch workspaces to start fresh. Usage limits can require you to wait.

Contact support opens the normal support form with the latest question for you
to review. It does not send an email automatically or attach the entire chat.

## Browse tool and workflow guides

In Help & Support, open Workflow guides and choose Browse all tool guides.
Use Search workflow guides or narrow Topic to find a task such as setting a
weekly target, comparing sales groups, or inviting a client. Expand a guide to
read its steps, examples and limits. Open page takes you to the relevant tool
when a link is shown. Your normal workspace permissions still apply.

These are the same reviewed guides Ask Decisionate cites. Browsing lets you
read every section, even when your particular question has no reviewed answer.

## Common checks

- No datasets: verify account/workspace and import status. A failed list request
  is different from a successful empty list. Retry the provided read control.
- No report-ready metrics: inspect the dataset, approved saved selection, date
  column and currency/policy warnings before selecting arbitrary fields.
- Insufficient relationship evidence: inspect real overlap, grouping, filters,
  variance and the observation count remaining after lagging.
- Anomaly not assessed: distinguish limited preceding history from no anomalies.
- Forecast unavailable: keep the selection and read seasonal/date/filter support
  warnings. A healthy Reports worker does not establish forecast availability.
- Save unconfirmed: preserve the draft and use recovery/verification controls.
  Do not repeatedly submit mutations or assume a failed response proves a failed
  save.
- Analysis queued or temporarily unavailable: preserve the selection, inspect
  progress and retry after recovery. Avoid creating many identical jobs.
- Email missing: confirm recipients and delivery history before resending. A
  completed scheduler request does not prove recipient delivery.

## Find the step-by-step guides and add sample datasets

Open Help & Support > Step-by-step product guides to view the complete
Decisionate guide or the Everyday business questions workbook. Guides by
business and connected tools lists the Shopify, Lightspeed and Square business
examples with their respective accounting, payment and advertising sources.
Choose Browse chapter guides for individual chapter PDFs. The PDF links open in
a new browser tab without requiring a download. Each guide links to Datasets >
Sample datasets and names the files, date fields, measures and filters for its
exercises.

In [Datasets](/datasets), expand Sample datasets and choose the matching topic.
Select Add to workspace next to a file to import it into the active workspace.
When the file is marked Added, open it under Saved Datasets or select it in your
analysis tool. Adding samples requires permission to upload datasets.

Physical shops covers Google Business Profile, store dashboards, unusual changes,
forecasting and a staffing comparison. Online and mixed sales covers reports,
relationships and return on spend, including two sales files and two spending
files. Customers and sales covers retention, product sales, conversion and
matching products by SKU or buyers by email. Money and cash covers profitability and cash
scenarios. Planning and weekly review refreshes dates for Spending Tests and
Weekly Reports. Match the Monday in the sample name to the start of the
last completed week in UTC. For example, Monday-2026-11-23 means the week
of November 23 through Sunday, November 29.
Connections and source formats shows samples for the catalog, including
file formats and databases. A practice sample is not a live connector.

Use an empty or test workspace where possible. Samples are fictional and
nothing is imported automatically. Keep them separate from real data and
don't schedule client emails from a test report.

## Practise product sales with the Square and Shopify samples

1. In the sidebar open Datasets, then Sample datasets > Customers and sales.
   Click Add to workspace beside square-product-lines.csv and shopify-product-lines.csv.
2. Open Datasets > Entity Matching. Set Entity type to Products. Under Datasets select
   only those two files. Set Identity column to sku and Record date column to
   date for each file. Keep Full history to retain all 64 records.
   Under Combine totals name the first total Units sold
   and select quantity in both files. Click Add another total, name it Net
   sales and select net_sales in both. Confirm the units and single counting.
3. Click Create matched dataset to open the linked dataset.
   These fictional files have 64 source rows and six distinct SKUs. The
   saved history retains the rows from products sold by only one store.
4. Click Compare product sales, or open Business Analysis > Product sales and
   select the saved match under Linked products. Under Rank products by choose
   Units sold. Check Recorded dates by source. Click Use available dates if
   needed: From should be 2025-01-02 and To 2025-02-01. Confirm the records,
   then click Show results. Open a product to see the source contributions.
   Click Edit report to repeat with Net sales instead of Units sold.

## Practise repeat buying across two sources

1. Open Datasets > Sample datasets > Customers and sales. Click Add to
   workspace for store-member-purchases.csv and web-member-purchases.csv.
   These are separate purchases. Do not include square-customer-purchases.csv:
   it contains both extracts together.
2. Open Datasets > Entity Matching, choose Customers and select only the two extracts
   under Datasets. For each one select email as Identity column and date as
   Record date column. Keep Full history and leave the first total blank. Click Create matched dataset,
   then Compare repeat purchases on the linked dataset.
3. In Business Analysis > Customer retention, under Purchase records choose
   Customers matched across sources, choose the saved linked customers, and
   select order_id for each source's Purchase ID. Set First recorded purchases
   from to 2025-01-01, History through to 2026-11-29, and Time to buy again to
   60 days. Confirm the records and click Show results. Check the number of
   eligible buyers, repeat buyers and the store-to-online return path.

## Send a useful support request

Open Help & Support and choose Support, Bug report or Feature request. Provide
the affected page, action, expected result, actual message, approximate time and
whether the issue repeats. The authenticated workflow supplies account/workspace
context. A screenshot can help if it excludes private records and secrets.

Do not include passwords, tokens, API keys, card details or unrestricted source
payloads. Raw stack traces and provider logs belong in an authorized diagnostic
channel, not a customer-facing chatbot.

Suspected cross-workspace exposure, destructive mistakes, disputed payments or
persistent failures require human support. Guidance does not mean a chatbot has
already inspected the account, fixed the issue or changed a setting.
