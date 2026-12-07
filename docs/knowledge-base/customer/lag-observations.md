# Timing, direction and minimum observations

Lag is the number of grouped calendar periods by which one series is shifted
relative to another. A lag of 2 means two days with daily grouping, two weeks
with weekly grouping, two months with monthly grouping, or two quarters with
quarterly grouping. It is not automatically a two-day conversion delay.

## Set direction per pair

Enable correlation analysis is checked by default when you select metrics from two or more datasets in Compare metrics.
When enabled, Delay to check and Maximum delay appear above Metric pairs.
Relationship direction defaults to Automatic (recommended): marketing leads,
sales follows, and other sources need stable historical predictive timing.
If no dependable leader is found, the preview says Not established and shows
the same-period relationship. Choose either named metric to override the suggestion.
A metric can follow
one metric and lead another; there is no need to assign one global direction to
the middle source.

Remove relationship pairs you do not want to analyze. Removed pairs are excluded
from relationship tests and cross-dataset movement contrasts, including in weekly
reports using that template. Restore a pair from Removed pairs to reuse its
previous direction. Removing a pair does not deselect its metrics: KPI and
anomaly analysis still assess each selected metric. Removing all pairs runs no
relationship tests. Removing a metric also clears exclusions involving it, so
reselecting that metric creates its pairs again.

The interface no longer offers Test both directions or Same-period comparison only. Directional timing includes
lag zero and eligible positive lags up to the selected maximum of 12 periods.
The maximum is not a search of every day from 1 to 365. A maximum lag of
zero also restricts every retained pair to its same-period test.

## Why one year can be insufficient

Reports and Relationships share a default minimum of 30 matched observations
and daily grouping, not 30 dates in the form. Explicit saved grouping and
thresholds are retained, including the previously saved 24-observation setting.
The editable minimum remains 24; 30 is the new default, not a new lower bound. Twelve
monthly source points fail that threshold. Filtering, non-overlapping dates,
missing buckets and shifting for lag can reduce the usable pair further.
The minimum must still be met after lagging. Positive-lag searches therefore
need more source history than a same-period comparison at the same threshold.
Constant or otherwise unsuitable series can prevent meaningful correlation even
when the nominal point count is large enough.

New report lag tests shift calendar buckets before dropping missing pairs. They
do not treat two neighboring surviving observations as adjacent calendar days
when dates between them were missing. Group more finely only if the source has
real observations at that finer frequency; do not manufacture history to pass a
threshold.

The best observed lag is a historical association under the selected tests.
Business timing knowledge should guide the hypothesis, and later independent
observations or an experiment should test it.
