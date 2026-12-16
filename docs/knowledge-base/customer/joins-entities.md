# Joining periods and matching entities

Joins, entity matching and relationship tests serve different purposes.
A join combines evidence on a key such as a normalized period. Entity matching
groups records describing the same customer or product. Correlation studies
whether metric values vary together; neither other operation proves causation.

## Join datasets by month

1. Open Datasets > Join datasets. Under Source datasets, select two to five
   original datasets. For each source, set Date column and select the metrics
   or columns to include. Add a source dimension filter if needed.
2. Choose the numeric aggregation and enter Start date and End date if you
   want to narrow the records. Choose Create joined dataset. It saves only
   months shared by all selected sources and leaves the originals unchanged.
3. Choose Open joined dataset to inspect the result. On a dashboard, select the
   saved join under Dataset. Check the shared periods and chart mappings before
   interpreting the result.
4. To make a variant, open the joined dataset from Datasets and choose Review
   join settings. Change the settings and create the join. To remove a saved
   join, delete that dataset from the Datasets list; changing your draft or
   changing the dashboard selection does not delete anything.

No overlapping normalized dates, invalid date values or overly narrow filters
can prevent a useful joined comparison. A join does not create missing business
activity or make different currencies equivalent. Use Reports for a broader
multi-metric review and a frozen analysis snapshot.

In Compare Groups, the dimension dropdown lists available dimensions from
each original dataset first, then columns saved in the join, even before you
choose a metric. The dataset name identifies the source of each dimension. A dimension from the
metric's own dataset can split the original rows into groups. A dimension from
another dataset can only group the metric's monthly totals: a shared month must
have a single known group value in that dataset. Months with missing or mixed
groups are skipped. This does not match individual records or assign sales to
specific ads. A column labeled "joined months" groups the saved monthly labels.
For example, to compare Online and Store sales in a month, choose the original
sales dataset's Channel, not the Channel labeled "joined months". Use the
latter only to group whole monthly totals by their saved labels.

Joined datasets are excluded from Compare metrics in
Business Analysis and from Weekly Reports. Use original datasets instead.
Existing saved report snapshots remain readable. An older report setup
with joined sources must remove them before running again.

## Match customer or product identities

Use Entity Matching when two systems record the same customers or products.
For example, a shopper may have different IDs online and in-store but the same
email. For products, a shared SKU (product code) can link both sets of records.
If you only want to compare ad spend with orders by date, use Business Analysis
> Compare metrics instead. You do not need to match identities first.

1. Open Datasets > Entity Matching. Under Choose source datasets, choose
   Customers or Products in Entity type. Under Datasets, search for and select
   at least two sources. To drop a source, use the remove button beside its name.
2. In Identity columns by dataset, choose one Identity column for each source
   that identifies the same person or product, such as email or SKU. Select
   each Record date column separately.
   Under Combine totals, one total is ready to fill in. Choose equivalent
   columns to add across sources, then select Add another total below the
   totals if needed.
   For Products, name a total and choose a sales column from every selected
   dataset before previewing. Customers can be matched without a total.
   Columns used in a total are included automatically.
3. Select Preview matches. Check the proposed groups and unmatched counts.
   Under Matches needing confirmation, approve only groups you know are the
   same entity. Exact shared identifiers are stronger than matching names.
4. Choose Save linked history. This creates a separate dataset with every
   original row, including unmatched rows. The source datasets are unchanged.
   Entity summary by source appears automatically when there are measures to
   summarize. The summary is part of the results, not another dataset.
5. Find the linked dataset in Datasets. For a report, open Business Analysis
   > Compare metrics > Add dataset and choose it. Use its shared
   record date and approved metrics. Saving linked history makes a snapshot;
   rerun matching to include new source records.

For a product ranking, use Compare product sales after saving a product match
with a combined sales measure. Pick dates and compare each product's combined
amount and source contributions. For customers, choose Compare repeat purchases
and select each source's purchase ID to see where the same buyers return.

Decisionate matches exact values after standardizing their format. It does not
guess that two different spellings, names or local IDs are the same person.

Preview matches shows any missing identity or total selections before a run.
If dataset columns cannot be loaded, Retry dataset columns keeps the chosen
sources and valid column selections. After saving, Linked history saved prevents
another identical save. Changing match approvals allows an updated save;
changing source or column selections requires another preview.

Linked history is a separate dataset with a shared record date, customer or
product identity, source dataset and source row. Original columns are kept with
source-specific names. Approved analytical measures keep their source's units,
currency and aggregation rules. Same-named amounts from different sources are
never automatically added together: a sale and an accounting invoice may be
the same transaction. Matching is not transaction deduplication.

The linked dataset is available for analysis when it has usable dates and
approved metrics. Select it as one dataset, in Compare metrics;
it does not count as two datasets in Multi dataset report. Filter by identity or
source dimensions as needed. Missing
dates, unapproved metrics and gaps remain unavailable; matching does not create
missing data. Aggregated source history cannot be used as individual source
records. Entity Matching is optional for reports, forecasts and relationships.

Shared emails and SKUs are stronger exact keys. Matches that depend on names,
phone numbers, custom columns or reused local IDs need confirmation in the
preview. Unconfirmed links remain separate; independently supported links and
all source rows are retained. The preview displays up to 100 uncertain groups
and 20 records per group. Larger groups cannot be confirmed in this view; refine
the identity columns. Additional unreviewed groups remain separate.

Entity summary by source shows one row per entity and source for up to 100
identified entities after saving. Each named measure, such as Units sold or
Net sales, has its own column showing that source's contribution. It uses
approved metric rules, not blanket addition of every numeric field. Matching
customers without selecting a total does not produce a metric summary.
Unidentified rows remain in linked history but are not assigned to a customer
or product summary.

Saving again with the same source datasets and entity type updates the linked
output. It is a saved snapshot, not a live connector; rerun matching to include
source updates. Other source combinations and older unified datasets are not
overwritten. Older unified datasets are labeled legacy summaries and cannot be
used as dated analytical history. Rebuild from original source records to create
the linked dataset; a first retained date on an old total is not transaction
history.

Exact normalized names are weaker evidence than a trustworthy shared identifier.
Two unrelated source systems can reuse a local customer or product ID. Confirm
that a selected key really denotes the same entity across sources rather than
assuming equal strings prove an identity. Do not submit personal identifiers to
a public chatbot for matching; use authorized workspace controls.

## Does Entity Matching create a dataset?

Yes. In Datasets > Entity Matching, Preview matches lets you check the proposed links
without creating a dataset. Save linked history creates a separate dataset
in Datasets. The originals stay unchanged, and every original row is kept.

The linked dataset keeps separate columns for each source and adds shared
fields such as the customer or product ID, record date and where the row came
from. You can use it in Business Analysis > Compare metrics > Single dataset
report once it has usable dates and selected metrics. It is not a live sync;
rerun matching and save again to include newer source records.

## Combine totals across matched records

Open Datasets > Entity Matching and select at least two source datasets. Under
Combine totals, one total is ready for Customers or Products. Name it (for
example, Units sold) and choose equivalent columns, such as quantity in the
store file and units_sold in the online file. For Products, choose a column
from every selected dataset. For Customers, choose at least two sources for
each total or leave the first total blank to match identities only. Use
Add another total for a second measure, such as Net sales.
You pick those columns only once. Confirm that the columns measure the same
thing in the same unit and that none of the records are counted twice.
Preview matches, confirm uncertain links, and Save linked history. Look for
Combined totals by match in the saved result or open the linked dataset from
Datasets. Each matched customer or product has its own row, with a separate
column for each named total, such as Units sold and Net sales. These totals
cover the saved records, not an independently selected
date range. Only measures that can be added are supported; money must have the
same recorded currency. If a match is missing a record or amount in any source
selected for that total, the result shows Missing source data instead of a
partial total. The table displays the first 100 cross-source matches.
It does not merge the source columns into a single chart metric or remove
duplicate transactions.

## Combine sales from two datasets

For totals per matched product or customer, use Combine totals in Entity
Matching. To create one sales metric you can chart, stack distinct sales as
described below.

For one sales metric to chart across all transactions, put distinct transactions from both systems into
one table with the same columns, for example Date, Order ID, Channel and Net
sales. This is stacking rows. If both sources are mapped to those four columns,
stacking 100 and 80 rows gives 180 rows and still four columns. If you keep extra
columns from either source, the stacked table can have more columns.

1. Prepare the combined CSV, Parquet file or read-only database query upstream.
   Match the column meanings and currency, and handle discounts, refunds and
   taxes the same way in each source. Use a reliable transaction key to avoid
   counting the same sale twice.
2. For a file, use Datasets > Add data > Upload file. For a database query, set
   it up through Connections. Check the imported dates and sales column.
3. In Business Analysis > Compare metrics > Add dataset, select the
   combined dataset and Net sales with Sum aggregation. To show totals separately
   by channel in the dashboard, use Edit dashboard > Compare Groups with Net sales
   as the metric and Channel as the dimension.

A $100 online purchase and a separate $80 in-store purchase can total $180.
A $100 sale and its $100 accounting invoice are one sale, not $200. Entity
Matching links customer or product identities; it does not merge sales columns,
standardize amounts, or deduplicate transactions for you. The optional totals
are a separate summary, not a replacement for the underlying metrics.

## Does stacking rows add columns?

Not if you align the columns first. If both sources use Date, Channel and Net
sales, stacking 100 and 80 rows gives 180 rows and still three columns. Keeping
extra fields from just one source can add columns, with blanks for other rows.
Entity Matching is different: it keeps each source's fields separate and adds
shared identity and source fields. It can show combined totals by match without
changing those rows. For a combined chart metric, use an aligned stack of
distinct transactions instead.
