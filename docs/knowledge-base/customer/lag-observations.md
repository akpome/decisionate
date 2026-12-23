# Timing, direction and minimum observations

Lag is the number of grouped calendar periods by which one series is shifted
relative to another. A lag of 2 means two days with daily grouping, two weeks
with weekly grouping, two months with monthly grouping, or two quarters with
quarterly grouping. It is not automatically a two-day conversion delay.

## Choose the outcome and inputs

After selecting metrics from two or more datasets in Performance Insights, find
Forecast and correlation metrics below your dataset and date selections. Choose one Outcome / revenue metric to forecast and
use the Input / expense metrics dropdown to select one or more metrics from other datasets. This reveals
Relationship analysis directly below the selected inputs; correlation is automatic. Without both roles, Preview analysis
still reports totals, trends and any enabled unusual-change checks. If the outcome
is selected, daily or weekly grouping also shows its forecast when history is available.

Under Delay to check, select a maximum from 1 to 12 calendar periods. An input
is tested against the outcome from one period later up to that maximum. The
report does not test input against input, same-period timing or outcome before
input. Choosing the order doesn't mean you've observed it reliably or proved
causation. This applies to Performance Insights; Weekly Reports keeps its own
relationship settings, and older saved reports keep their original results.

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
