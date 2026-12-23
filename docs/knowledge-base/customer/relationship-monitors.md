# Saved relationships versus report relationships

Relationships is a separate page for a saved monitor comparing two metrics from
different datasets. Performance Insights is the broader review workflow with
multiple metrics, period movements, anomalies and cross-source findings.

## Set up a two-metric monitor

1. Open Relationships from the sidebar. Pick the two datasets and the one
   metric to compare from each, for example ad spend and orders.
2. Review both Date columns. Use Dimension column and Unique values on either
   side if you want only a store, channel or other group. Check the data actually
   overlaps after filtering. Choose a grouping and aggregation that fit both metrics.
3. On the dataset with the result you want to study (for example, orders),
   choose Use as outcome. The other dataset becomes Input / expense. Click
   Preview relationship and read the coefficient, matched observations and
   observed delay. To switch roles, choose Use as outcome on the other dataset;
   an open preview recalculates without changing the datasets or filters.
4. Choose Save relationship below the result to keep the setup in Saved
   relationships. Changing a dataset, metric, date column, filter or setting
   clears the old preview; preview again before saving. An opened saved
   relationship does not need to be saved again unless its setup changes.
   For a name-only change, choose Edit name in the result and then Save name.
   The existing saved relationship and its evidence are unchanged except for its title.
Missing selections appear beside the preview action. Refresh reloads available
datasets and saved relationships without resetting valid selections. If columns
fail to load, use Retry dataset columns.

New analyses on both pages default to Spearman, daily grouping, Sum aggregation
where applicable, 30 minimum historical observations, and a maximum lag of 12 grouped
periods. Correlation method, Minimum historical
observations and Maximum lag are visible in Relationship analysis rather than
hidden in advanced options. Valid deliberately saved settings are retained.

Relationships checks whether the input changes before or alongside the outcome,
using zero through Maximum lag. You can use any appropriate numeric input, not
just an expense. Choosing roles is a test of timing, not a claim that the input
caused the outcome. The 12-period maximum is the same for daily, weekly, monthly
and quarterly grouping; it is not an automatic conversion into days. Compare
metrics in Business Analysis selects one outcome and multiple inputs by metric.

There is no new fixed-lag editor. Existing saved fixed-lag monitors retain their
original timing, shown as Saved fixed lag, until you select an outcome to run a
new timing search. Previously saved automatic comparisons keep their evidence
and show their observed timing order until you select an outcome. Saved grouping and observation thresholds, including weekly
grouping and a 24-observation threshold, are not overwritten by the new defaults.

The observation minimum is enforced after filtering, grouping and lagging.
Insufficient observations produce insufficient data, not a usable correlation.
Observation and lag limits persist with each monitor and are reused for its
scheduled evaluation. Existing monitors without a saved history threshold use
24 for backward compatibility; newly created analyses default to 30. Read the
matched periods, timing, strength and credibility before
saving. Shared defaults do not make the two workflows identical: the saved
monitor retains its fixed/automatic timing and stability scoring, while Reports
supports multiple pairs and its report-specific calendar alignment and testing
limits. Neither workflow proves causation.

## Read an opened saved relationship

The Correlation coefficient panel names the result being measured. More history needed
means there are fewer matching grouped periods than this monitor requires; for
example, 12 matching monthly periods do not meet a saved minimum of 24. Overlapping
dates alone do not satisfy that minimum. The panel shows the matched and required
counts. Correlation unavailable can also mean the matched values cannot produce a
score, such as a metric that does not vary. Analysis unavailable instead indicates
that the source data or a saved filter could not be used; check the accompanying
message.

The coefficient and lag are visible in the opened result. Lag (observed) shows the
selected delay with its grouping unit and the metric order when the delay is
positive. A valid same-period comparison shows 0 (same period). A computed lag
with limited timing evidence remains visible with a tentative-timing warning;
insufficient evidence shows Not established rather than implying a zero lag.
A manual comparison shows Lag (selected comparison), not an estimated delay.
Detailed timing candidates remain available under View timing evidence.

Delete a saved relationship with its trash button in Saved relationships. Opening
the evidence does not add a second delete control. Deletion requires confirmation
and also removes the opened evidence if it belongs to that relationship.

## When to use Reports instead

Use Performance Insights when several sources or metrics need to be analyzed
together, or you need anomalies, a frozen report snapshot and related decision
outcomes. A saved two-metric monitor is not a multivariate causal model, and a
report's collection of pairs is not one either.

## Historical advanced analysis

The former advanced matrix/explorer, its separate worker and rollout variables
have been retired. Historical completed evidence can remain readable, and old
links may redirect to the evidence viewer. That does not mean new advanced runs
can be submitted there. A new report seeded from historical evidence recalculates
current authorized inputs and retains its source reference; it does not recreate
the original frozen run automatically.

If a saved monitor is removed, review weekly alert selections that referenced it
instead of assuming the deleted relationship continues to provide current data.
