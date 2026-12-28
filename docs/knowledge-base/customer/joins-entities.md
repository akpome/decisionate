# Merging rows, joining periods and matching entities

Merge datasets stacks rows when both sources record the same kind of event.
A merge keeps every row, even when dates or other values repeat.
A join combines evidence on a key such as a normalized period. Entity matching
groups records describing the same customer or product. Correlation studies
whether metric values vary together; neither other operation proves causation.

## When should I use Merge, Join or Entity Matching?

- **Merge datasets** makes one longer table from two sources with equivalent
  fields. It works for sales, service records, and other data, not just
  customers and products. Stack store and web sales, for example, so that both
  feed one Net sales column. If the same product is known as P-01 and WEB-01,
  you can give those two SKU values one label without changing product names
  or removing sales rows. If the values already agree, no mapping is needed.
- **Join datasets** puts measures side by side by date, shared values such
  as SKU or order ID, or a combination such as SKU and date.
  Use it for charts comparing store visits and orders without treating visits
  as order rows. The default keeps only matches present in every source.
  A left join keeps the first dataset's groups. A full outer join keeps all groups.
- **Entity Matching** links records that describe the same customer or product.
  Use it for questions such as "Did this customer buy again in another store?"
  or "How many units did this product sell across both systems?" It saves a
  shared identity for linked rows. It does not match Decisionate user accounts.

Matching values in Merge is enough when your goal is a consistent label in a
single column. Use Entity Matching when the analysis needs linked identities,
unmatched records, or a summary by matched customer or product and source.

Open **Datasets** in the sidebar. Expand **Product guidance** to read each
workflow, or choose **Join datasets**, **Merge datasets**, or **Entity Matching**
at the top to start. Each saves a separate dataset without editing the
source files. The saved result is a snapshot; it does not refresh when a
source changes. If you cannot create a dataset, check your workspace access.

## Create, name and reopen a combined dataset

All three setup pages have a Dataset name field. Keep its automatic suggestion
or enter a descriptive name before creating the dataset. You do not need to
enter the .parquet extension. The creation and edit buttons are:

- Join datasets: Create joined dataset, then Edit join.
- Merge datasets: Create merged dataset, then Edit merge.
- Entity Matching: Create matched dataset, then Edit match.

The creation button opens dataset details automatically after a successful
save. Entity Matching may first ask you to confirm uncertain identities.
Scroll to Dataset Preview at the bottom to inspect records and find the edit
button. To reopen the result later, choose its name in Datasets. Use the edit
button to change the saved name or setup, then click Save changes. The same
dataset opens again at its original link; its source datasets do not change.
Previously generated reports retain their original evidence. If you rename or
remove a metric, review any dashboard or report setup that uses it.

## Merge datasets by stacking rows

Use this when two datasets describe the same kind of record, for example online
and in-store sales. A merge keeps all dates; it doesn't require overlap or add
up rows that share a date.

1. Open Datasets > Merge datasets. Under First dataset and Second dataset,
   select two different datasets.
2. For each source, under Date column select its record date. Under Numeric
   date order choose Month / Day / Year if 03/04/2026 means March 4, or
   Day / Month / Year if it means April 3. Year-first dates such as 2026-03-04
   work with either choice. A timestamp keeps its written calendar day. Use
   Combined date column name to override the default name, date.
   Leave Date range on **Full history** for every row in both sources,
   even if their dates differ. Or select **Custom date range** and enter
   Start date and End date. Both dates count. Each file must contain at
   least one record in the range. Rows without a date are excluded only
   when you choose a range.
3. Under Column pairs, select the matching fields under First dataset column
   and Second dataset column. Enter Combined column name to rename the output;
   leave it blank to use the first source's column name. Choose Add column pair
   for each additional field. Columns not paired are not copied. Use distinct
   output names; source_dataset is reserved.
4. Keep original values is the default for each dimension pair. This puts both
   columns into one output column without matching or renaming their values.
   Choose Map values only for a pair that needs it. For example, map different
   codes in the SKU pair and leave product names and other pairs set to
   Keep original values. If the same SKUs are already used in both datasets,
   keep the original values for that pair too.
   Value mapping displays the unique values that are not already in both
   columns. Exact matches keep their labels and are not offered for mapping.
   Choose one from First dataset
   value and one from Second dataset value. For longer lists, use Search values
   or Load more values. Under Mapped value name (optional), keep the suggestion
   (both values separated by an underscore, such as Tumbler_Glass cup) or
   enter a name like Cup. Clearing the field uses the suggested name. Click
   Add mapping to set up another value pair. Create merged dataset or Save
   changes also applies the last complete pair without clicking Add mapping.
   To revise an existing mapping, reselect both values and change the name.
   Both source values use that label in the merged column. The source files
   and row count do not change. If a saved table still shows the two original
   values, open Edit merge, check that both values are selected under Map
   values, and click Save changes.
5. Below First dataset and Second dataset, keep the suggested Dataset name
   or edit it. Choose Create merged dataset. Dataset details opens
   automatically. Scroll to Dataset Preview at the bottom. Check that the row
   count equals both inputs added together. The source_dataset column holds
   the original dataset name on every row. To compare sources on a dashboard,
   select the merged dataset, then group or filter by source_dataset.
6. At the bottom of the page beside Dataset Preview, select Edit merge to reopen the saved sources, date
   settings, column pairs and value mappings. Click Save changes to update the
   same dataset and reopen its details. This does not create another dataset.

Both date columns are normalized to YYYY-MM-DD before stacking. The saved
dataset is sorted oldest to newest; rows without dates are kept at the end.
Nonblank dates that cannot be read stop the merge without creating a dataset.
Numeric pairs stay numeric when both inputs are numeric; mixed types are saved
as text. Pair fields with the same meaning and units. A merge does not convert
currencies or remove duplicate sales; overlapping records are kept. The
original datasets are unchanged, and the saved merge is a snapshot.

To practise, open Datasets > Sample datasets > Customers and sales. Choose
Add to workspace for square-product-lines.csv and shopify-product-lines.csv.
In Merge datasets choose date for both dates. Pair sku with sku and use Add
column pair for product_name, quantity and net_sales. Keep original values for
SKU and product name. Create merged dataset should give 64 rows: 32 from each
source. Try Edit merge > Custom date range from 2025-01-02 to 2025-02-01.
Save changes leaves 62 rows. Choose Full history and save again to restore all 64.
To practise mapping, use shopify-product-sku-aliases.csv **instead of**
shopify-product-lines.csv. In the SKU pair, map P-01 and WEB-01 to P-01.
The two Shopify files contain the same sales, so never count both.

## How do I name a merged dataset?

Open Datasets > Merge datasets. Choose the two sources. Below the First dataset
and Second dataset selectors, Dataset name is filled from both source names.
Keep that suggestion for the automatic name, or change it to a name such as
Store and online sales by SKU. Choose the date columns and column pairs, then
click Create merged dataset. Dataset details opens automatically.
Look for Store and online sales by SKU.parquet at the top of the result and in
Datasets. You do not need to type the extension.

Dataset name names the whole result. Combined column name names just one
column, and neither field renames either source dataset.

## How do I edit a saved merge?

1. Open Datasets and select the saved merged dataset by name.
2. Scroll to Dataset Preview at the bottom and click Edit merge. It reopens the selected sources,
   date settings, column pairs and saved mappings.
3. Update the settings you need. To rename the result, change Dataset name.
   Click Save changes. The updated table opens at the same dataset link.
4. Datasets lists the updated merge in place of the previous result. No new
   dataset is added, and neither source dataset is changed.

Dashboards and report setups that use this merge still point to the same
dataset. If you rename or remove a column, update any setup that uses that
column. Previously generated reports are not rewritten. To keep two separate
versions, start a new merge from Datasets > Merge datasets instead.

## How do I join datasets by SKU, order ID or another column?

1. Go to **Datasets > Join datasets**. Under Source datasets select two
   to five datasets. Name the result. Under **Match on** choose **Matching
   columns** if dates do not matter. This works without a date column.
2. Select **Records to keep**. **Shared by all datasets (inner join)** keeps
   only matches found everywhere. **All from the first dataset (left join)**
   keeps every group from the chosen **First dataset** and adds matches from
   the others. **All from every dataset (full outer join)** includes groups
   even if they appear in only one source. Missing matches are blank, not zero.
3. For **Match column 1** pick the field containing the same identifier in
   each source. Different names work: sku in one file can match item_code in
   another. Select one to three matching columns in the same order. Values
   are compared after trimming outer spaces. Case and leading zeros in
   text matter. Blank or incomplete keys never match. If kept, each stays
   on a separate row. Check the original files for missing IDs and lost zeros.
4. Under **Metrics or columns to include**, select at least one additional
   field per dataset. Choose **Sum** to total sales. Decisionate groups
   repeated records in each source before joining; three sales on one side
   and four on the other produce one comparison row, not twelve. The column
   called Key uses the first dataset's field name. Click **Create joined
   dataset** and check Dataset Preview.

To find orders without matching payments, select orders first and payments
second. Use the left join on order ID. A blank payment means no matching
amount in these records. Check payment dates, filters and IDs before following up.

For sales by SKU per day, choose **Date and matching columns**, then **Daily**
under Join by. Set each date column and pick SKU in each first matching
field. Choose a second column such as store if the same code is reused
across stores. Both the date and all selected values must agree. To limit
records without matching dates, use Matching columns with Custom date
range. Use the saved fields for
group comparisons. A join without a date does not create a time series.

Try **Sample datasets > Customers and sales**. Add square-product-lines.csv
and shopify-product-lines.csv. Choose Matching columns, sku for both, Sum
and only net_sales from each file. The inner join gives four SKUs, a left
join with Square first gives five, and the full outer join gives six. P-01
shows 392 and 301. P-00 appears only in Square, P-05 only in Shopify.

## Which dates does a join include by default?

In **Datasets > Join datasets**, **Date range** defaults to **Full history**.
There is no cutoff based on today's date. A date join with the default inner
join keeps every day or month present in all selected sources, across all
years. The overlapping date range shows where their histories overlap,
not a guarantee of records on every date. Missing dates are skipped.
Source filters and matching columns can also reduce the matches.

For example, if sales cover 2021 to 2025 and ads cover 2023 to 2026, the
inner join compares shared dates in 2023 to 2025. A left join with sales
first keeps its 2021 to 2025 history. A full outer join keeps all recorded
dates across 2021 to 2026. Neither fills unmatched revenue or spending with zero.

To narrow the history, select **Custom date range**. Choose the **Date column**
in each dataset and enter **Start date** and **End date**. Both dates count.
Filters apply before totals are calculated, so a partial month includes only
the selected days. For one day enter the same date twice. For example, with
the Square and Shopify product lines samples, set both dates to 2025-01-02.
With Daily and Sum, net_sales shows 41 and 28 respectively.

With **Matching columns**, Full history uses all rows regardless of date.
If each source has a date column, a custom range limits rows before grouping
by the identifier. A sale and a payment can then match on order ID even if
they happened on different days in that range.

Saved joins reopen with their existing dates or saved period. To remove
the limits, choose **Edit join > Date range > Full history > Save changes**.
The saved join is a snapshot. Weekly Reports rebuilds a separate copy of eligible
joins using the latest available sources; it does not fetch older connector history.

## Join datasets by month or day

1. Open Datasets > Join datasets. Under Source datasets, select two to five
   source datasets. Keep the suggested Dataset name or enter your own.
   For each source, set Date column and check the fields
   under Metrics or columns to include. Use Unselect all if you only want a few
   of the default metrics. Add a source dimension filter if needed.
2. Under **Join by**, keep **Automatic** to match year, month and day when
   every selected date column contains daily dates. A month-only source
   switches the join to **Monthly**. Choose **Daily** to require exact dates
   or **Monthly** to compare monthly totals. Set Aggregate to Sum for amounts
   you want to total. Leave **Date range** on **Full history**, or choose
   **Custom date range** and enter Start date and End date. Choose
   Create joined dataset. It saves only periods shared by all selected sources
   and leaves the originals unchanged.
3. The dataset details page opens automatically. Scroll to Dataset Preview
   to inspect the dates or months. To include unmatched dates, change
   **Records to keep** to a left or full outer join. On a dashboard, select the
   saved join under Dataset. Check the shared periods and chart mappings before
   interpreting the result.
4. To edit, open the joined dataset and click Edit join beside Dataset Preview.
   The saved name, sources, dates, measures, filters and aggregation reopen.
   Change them as needed and click Save changes. The same dataset link opens;
   no new dataset is created. Start a new join from Datasets if you need a
   separate version. Delete an unwanted join from the Datasets list.

To practise, open Datasets > Sample datasets > Customers and sales. Choose
Add to workspace for square-product-lines.csv and shopify-product-lines.csv.
In Join datasets select both, set Date column to date, and keep only net_sales
under Metrics or columns to include for each. Keep Full history and set
Aggregate to Sum. With Automatic, **Create joined dataset** gives 31 shared
dates from January 2 through February 1, 2025. The January 2 row shows 41
for Square and 28 for Shopify. January 1 is missing from Shopify, so Square's
40 for that day is left out, not matched to January 2 or filled with zero.
Multiple transactions on the same day are aggregated separately in each
source before matching. This joins daily totals, not individual purchases.

To practise a monthly comparison, start a separate join and set **Join by**
to **Monthly**. Create joined dataset should show two shared periods:
January and February 2025, with a separate sales column for each source. The
January row shows 1,705 in Square sales and 1,275 in Shopify sales. February
shows 71 and 117, respectively. The totals are 1,776 and 1,392. The samples
cover only part of February, so do not interpret the lower totals as a decline
in monthly sales. A join keeps the two sales columns separate; it does not
create a combined sales measure.

No shared dates, invalid date values or overly narrow filters
can prevent a useful joined comparison. A join does not create missing business
activity or make different currencies equivalent. Use Reports for a broader
multi-metric review and a frozen analysis snapshot.

For joins by date alone, the Compare Groups dropdown lists available dimensions from
each original dataset first, then columns saved in the join, even before you
choose a metric. The dataset name identifies the source of each dimension. A dimension from the
metric's own dataset can split the original rows into groups. A dimension from
another dataset can only group the metric's daily or monthly totals: a shared period must
have a single known group value in that dataset. Periods with missing or mixed
groups are skipped. This does not match individual records or assign sales to
specific ads. A column labeled "joined days" or "joined months" groups the saved labels.
For example, to compare Online and Store sales in a month, choose the original
sales dataset's Channel, not the Channel labeled "joined months". Use the
latter only to group whole periods by their saved labels.

For Performance Insights and weekly comparisons, use a join saved in Datasets
with Daily and Sum. It can also match on columns such as SKU. Select **period**
as the date and check the measures. A monthly total or a match by SKU alone
cannot tell you how much sold in a particular week.

Weekly previews and emails rebuild joined, merged and entity-matched data from
the original datasets in your workspace. The weekly copy uses the report week
and the history needed for comparisons, even if you saved a shorter range.
Your saved table, its dates and earlier reports do not change. The report
keeps the matching rules, value mappings, join type and non-date filters.
Update the original sources first. Uploading a new file as a different dataset
does not replace a source in a saved setup.

## How do I name or edit a joined dataset?

1. Open Datasets > Join datasets. Select your sources under Source datasets.
   Keep the suggested Dataset name or enter Monthly store and online sales.
   Finish selecting dates, columns and aggregation, then click Create joined
   dataset. Your named dataset opens automatically.
2. To change an existing join, select its name from Datasets and scroll to
   Dataset Preview. Click Edit join beside the heading, not a dashboard control.
   The saved sources, date columns, date range, metrics, dimension filters and
   aggregation reopen. Existing monthly joins stay monthly. To change one
   to daily, select Daily under Join by and check that each source has full dates.
3. Change Dataset name or any settings, then click Save changes. The details
   page reopens for the same dataset with the updated name and records. Neither
   source file is overwritten. Existing dashboards still refer to this dataset.
4. To keep a separate result, start a new join from Datasets > Join datasets
   with a different name instead of editing the existing one.

For example, rename Monthly store and online sales to Monthly store and online
sales - revised. You should see the new name at the same dataset link and in
the Datasets list, not a second dataset from the edit.

## Match customer or product identities

Use Entity Matching to link customers by email or products by shared SKU across
online and physical stores. To compare ad spend with orders by date, use
Business Analysis > Performance Insights without matching identities first.

1. Open Datasets > Entity Matching. Under Choose source datasets, choose
   Customers or Products in Entity type. Under Datasets, search for and select
   at least two sources. To drop a source, use the remove button beside its name.
   Keep the automatic Dataset name or enter your own.
2. In Identity columns by dataset, choose one Identity column for each source
   such as email or SKU. Select each Record date column separately.
   Under Date range, keep Full history to retain all source records. Or choose
   Custom date range and enter both dates or click Use shared dates.
   Under Combine totals, name a total and select equivalent columns. Click
   Add another total if needed. For Products, choose a comparable sales or
   quantity column from every dataset. Customers can be matched without
   a total. Confirm the same unit and that no record is counted twice.
   Columns used in a total are included automatically.
3. Click Create matched dataset. Exact matches save directly and open the dataset.
   If Matches needing confirmation appears, approve only groups you know
   are the same entity, then click Create matched dataset again. Unchecked groups
   remain separate.
4. The linked dataset contains every row within the chosen scope, including
   unmatched rows. The source datasets are unchanged. Matching dates in the
   Source section records the selected date range.
5. Scroll to Dataset Preview at the bottom to inspect the saved records.
   The table contains Date, Identity (the original selected identifier),
   Source, Match status and one column for each named total.
   Rows are sorted by date. Use the metric checkboxes and Save column
   selection to choose the measures for analysis. In Business Analysis > Performance Insights > Add
   dataset, select the linked file and its approved metrics. Expand Match
   summary below Metrics to see match counts and Entity summary by source.

For a product ranking, use Compare product sales after saving a product match
with a combined sales measure. Pick dates and compare each product's combined
amount and source contributions. For customers, choose Compare repeat purchases
and select each source's purchase ID to see where the same buyers return.

To practise product matching, add square-product-lines.csv and
shopify-product-lines.csv from Datasets > Sample datasets > Customers and sales.
Choose Products, sku as both Identity columns, and date as both Record date
columns. Keep Full history for this exercise. Under Combine totals, name the
first total Units sold and choose
quantity for both files. Use Add another total to add Net sales with net_sales
from both files. Confirm the totals and click Create matched dataset. The sample has 6
identities, 51 rows matched across sources, and 13 unlinked rows. All 64 rows
remain; Units sold and Net sales each have one column.

Decisionate normalizes exact values. It does not guess at aliases.

Create matched dataset is disabled until identity, date range and total selections are valid.
If dataset columns cannot be loaded, Retry dataset columns keeps the chosen
sources and valid column selections. After saving, the dataset opens directly.
Use Edit match to change the matching setup, then click Save changes.

Linked means the identity occurs across sources within the selected period; Unlinked means it did not
link across sources. Each row's combined metric is that source's own value,
not an already aggregated total. Other original columns stay in their source
datasets. Purchase references required for linked analyses are kept internally.
Entity Matching does not remove duplicate transactions.

The linked dataset is available for analysis when it has usable dates and
approved metrics. In Performance Insights, the linked output counts as one dataset
even though it contains multiple sources. Filter by identity or source.
Missing dates and amounts remain unavailable. Aggregated source history
cannot be used as individual records. Entity Matching is optional for reports,
forecasts and relationships.

Shared emails and SKUs are stronger exact keys. Matches that depend on names,
phone numbers, custom columns or reused local IDs may need confirmation when
saving. Unconfirmed links remain separate; other supported links are retained.
The review displays up to 100 uncertain groups and 20 records per group.
Refine the identity columns if a group is too large to confirm.

Entity summary by source shows one row per entity and source for up to 100
identified entities in Match summary on the dataset details page. Each named measure, such as Units sold or
Net sales, has its own column showing that source's contribution. Customers
matched without a total have no metric summary. Unidentified rows are retained
but not assigned to an entity summary.

Saving again with the same sources and entity type updates the linked output.
Use Edit match on the dataset to change its name or matching settings. Rerun
matching to include source updates because the output is a snapshot, not a
live sync. Weekly Reports refreshes its own copy automatically.
Rebuild older legacy summaries from the original records before using them
as dated history. Reselect changed metric names in saved dashboards or reports.

Keep personal identifiers inside authorized workspace tools, not public chats.

## How do I set the date range for Entity Matching?

1. Open Datasets > Entity Matching, or select a saved linked dataset and
   click Edit match beside Dataset Preview.
2. Choose a Record date column for each dataset. Check its available dates
   displayed under the selector.
3. Under Date range, keep **Full history** to use every record in each source,
   including dates outside the overlap. To limit matching, choose **Custom date range**
   and enter Start date and End date, or click Use shared dates to fill in the
   overlapping period. Both dates count.
4. Confirm combined totals if selected. Click Create matched dataset for a new match
   or Save changes when editing. Only records within the range participate
   in matching and totals. A custom range excludes undated records. Each source must
   have some records in the chosen period.
5. On the linked dataset check Matching dates in the Source section.
   To restore all records, including undated rows, click Edit match,
   select Full history, confirm the totals, then click Save changes.

For the Square and Shopify product samples, Use shared dates selects
2025-01-02 to 2025-02-01. This keeps 62 rows, compared with 64 for Full history.
Changing the scope updates the existing linked dataset without modifying
either original file. Keep all available purchase history when measuring
repeat customers so that earlier purchases are not unnecessarily excluded.
To compare products over a shorter period without changing the linked
dataset, use the From and To fields in Business Analysis > Product sales.

## How do I edit a saved match?

1. Open Datasets and select the linked dataset you want to change.
2. Scroll to Dataset Preview at the bottom and click Edit match. The saved sources, identity
   columns, date columns, date range and combined totals reopen.
3. Under Dataset name change the name if needed. Review the saved column
   selections and choose Custom date range or Full history. Older matches may require
   confirming recovered mappings.
4. Confirm the same-unit and no-double-counting statement when totals are
   selected. Click Save changes. Verify any matches needing confirmation and
   click Save changes again if necessary.
5. The updated table reopens at the same dataset link.
   No new dataset is created. The original source datasets are unchanged.

If you rename or remove a combined metric, update saved dashboards and reports
that use it. To name a new linked dataset, use Dataset name in the initial
Entity Matching setup before saving linked history.

## Does Entity Matching create a dataset?

Yes. In Datasets > Entity Matching, Create matched dataset creates a separate dataset
and opens its details page. If uncertain identities need confirmation,
review them before the dataset is created. The originals stay unchanged,
and every row within the selected date range (or all records when no dates
are set) is kept.

The linked dataset keeps Date, Identity, Source, Match status
and one shared column per named combined metric. You can use it in
Business Analysis > Performance Insights via Add dataset
once it has usable dates and selected metrics. You can also open Dashboard from
its dataset details and use record_date for the date filter. If there are no
records in the selected dates, click Use available dates to show the history.
It is not a live sync;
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
Click Create matched dataset. Confirm uncertain links if requested, then click
Create matched dataset again. On the saved dataset, expand Match summary below Metrics.
Each matched customer or product has its own row in Combined totals by match, with a separate
column for each named total, such as Units sold and Net sales. These totals
cover the saved records, not an independently selected
date range. Only measures that can be added are supported; money must have the
same recorded currency. If a match is missing a record or amount in any source
selected for that total, the result shows Missing source data instead of a
partial total. The table displays the first 100 cross-source matches.
Dataset Preview shows the underlying dated records, including unlinked
identities. Each named total is also a single chart metric.
Matching does not remove duplicate transactions.

## Combine sales from two datasets

For totals per matched product or customer, use Combine totals in Entity
Matching. The named totals are also individual chart metrics in the saved
linked dataset. Use Merge instead if you want to stack sales without
resolving customer or product identities.

For one sales metric to chart across all transactions, use Merge datasets to
stack distinct sales from both systems into one table.

1. Check that both sources use the same currency and handle discounts, refunds
   and taxes the same way. Check that you aren't counting a sale twice.
2. Open Datasets > Merge datasets. Choose both date columns, pair their sales
   columns and name the result Net sales. Pair transaction IDs and channels if
   both sources have them. Choose Create merged dataset to open the new table.
3. In Business Analysis > Performance Insights > Add dataset, select the
   combined dataset and Net sales with Sum aggregation. To show totals separately
   by channel in the dashboard, use Edit dashboard > Compare Groups with Net sales
   as the metric and Channel as the dimension.

A $100 online purchase and a separate $80 in-store purchase can total $180.
A $100 sale and its $100 accounting invoice are one sale, not $200. Entity
Matching links customer or product identities and stacks explicitly selected
compatible sales columns. It does not standardize currencies or deduplicate
transactions for you.

## Does stacking rows add columns?

Merge datasets creates one column for the date, one for each pair you select,
and one for the source dataset name. For example, mapping Date, Channel and Net
sales from files with 100 and 80 rows gives 180 rows and four columns, including
source_dataset. Entity Matching also stacks records and creates one column
per combined total, but includes the original identity and
match status so you can analyze the same customer or product across sources.
